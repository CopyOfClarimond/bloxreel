//! Resumable multipart upload (docs/desktop-api.md: uploads/start, complete, abort).
//! The signed URLs, upload id and finished ETags are kept on disk, so a killed app, a sleeping PC
//! or dropped Wi-Fi re-sends only the missing parts. URLs last 15 minutes; after that the upload is aborted and restarted.
use crate::api::{self, ApiState};
use crate::media::work_dir_path;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::Read;
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncReadExt, AsyncSeekExt};

#[derive(Serialize, Deserialize, Default)]
struct Saved {
    sha256: String,
    bytes: u64,
    key: String,
    upload_id: String,
    part_size: u64,
    urls: BTreeMap<u32, String>,
    done: BTreeMap<u32, String>,
}

#[derive(Deserialize, Serialize)]
pub struct ClipMeta {
    id: String,
    #[serde(rename = "startS")]
    start_s: f64,
    #[serde(rename = "endS")]
    end_s: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    signals: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    score: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<String>,
}

fn e2s<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn sha_file(path: &std::path::Path) -> Result<String, String> {
    let mut f = std::fs::File::open(path).map_err(e2s)?;
    let (mut h, mut buf) = (Sha256::new(), vec![0u8; 1 << 20]);
    loop {
        let n = f.read(&mut buf).map_err(e2s)?;
        if n == 0 { break; }
        h.update(&buf[..n]);
    }
    Ok(format!("{:x}", h.finalize()))
}

/// Before the slow hashing: a quit in the middle must still find this render at the next start (media.rs resumable).
/// The empty state does not parse, so that upload starts from the beginning.
fn mark_pending(state_path: &std::path::Path) -> Result<(), String> {
    if state_path.exists() {
        return Ok(());
    }
    std::fs::write(state_path, "{}").map_err(e2s)
}

fn is_uuid(s: &str) -> bool {
    s.len() == 36 && s.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// kind "final": the edited video. kind "clip": a raw recording; `clip` is then required (its id is the
/// moment id the recipe uses as clipId).
/// "network: ..." and "http 5xx" errors keep the saved state: calling again sends only what is missing.
#[tauri::command]
pub async fn upload_video(app: AppHandle, st: State<'_, ApiState>, video_id: String, kind: String, path: String, clip: Option<ClipMeta>) -> Result<(), String> {
    match upload_once(&app, &st, &video_id, &kind, &path, &clip).await {
        Err(e) if e == EXPIRED => upload_once(&app, &st, &video_id, &kind, &path, &clip).await,
        r => r,
    }
}

/// The saved upload is dead and was dropped; the next try starts a new one.
const EXPIRED: &str = "upload expired";

enum PartError {
    Dead,
    Network,
}

/// Sends one part, with a few quick tries. Returns its ETag.
async fn put_part(client: &reqwest::Client, url: &str, buf: &[u8]) -> Result<String, PartError> {
    for attempt in 0..4u64 {
        // Plain client call: signed R2 URLs never get our bearer token.
        if let Ok(r) = client.put(url).header("Content-Type", "video/mp4").timeout(std::time::Duration::from_secs(600)).body(buf.to_vec()).send().await {
            let s = r.status();
            if s.is_success() {
                return r.headers().get("etag").and_then(|v| v.to_str().ok()).map(str::to_string).ok_or(PartError::Dead);
            }
            if s.is_client_error() && ![408, 429].contains(&s.as_u16()) {
                return Err(PartError::Dead);
            }
        }
        tokio::time::sleep(std::time::Duration::from_secs(1 << attempt)).await;
    }
    Err(PartError::Network)
}

async fn upload_once(app: &AppHandle, st: &ApiState, video_id: &str, kind: &str, path: &str, clip: &Option<ClipMeta>) -> Result<(), String> {
    if !is_uuid(video_id) || !["clip", "final"].contains(&kind) || (kind == "clip") != clip.is_some() {
        return Err("bad upload arguments".into());
    }
    if clip.as_ref().is_some_and(|c| !is_uuid(&c.id)) {
        return Err("bad clip id".into());
    }
    let work = work_dir_path(app)?;
    let file = std::fs::canonicalize(path).map_err(e2s)?;
    if !file.starts_with(std::fs::canonicalize(&work).map_err(e2s)?) {
        return Err("file must be inside the work folder".into());
    }
    let bytes = std::fs::metadata(&file).map_err(e2s)?.len();
    std::fs::create_dir_all(work.join("uploads")).map_err(e2s)?;
    let label = clip.as_ref().map(|c| c.id.clone()).unwrap_or_else(|| "final".into());
    let state_path = work.join("uploads").join(format!("{video_id}-{label}.json"));
    if clip.is_none() {
        mark_pending(&state_path)?;
    }
    let sha256 = { let f = file.clone(); tokio::task::spawn_blocking(move || sha_file(&f)).await.map_err(e2s)?? };
    let save = |s: &Saved| std::fs::write(&state_path, serde_json::to_string(s).unwrap()).map_err(e2s);
    let mut saved: Saved = std::fs::read_to_string(&state_path).ok().and_then(|s| serde_json::from_str(&s).ok())
        .filter(|s: &Saved| s.sha256 == sha256 && s.bytes == bytes && !s.upload_id.is_empty()).unwrap_or_default();
    let resumed = !saved.upload_id.is_empty();

    if !resumed {
        let r = api::request(st, "/api/uploads/start", Some(json!({ "videoId": video_id, "kind": kind, "bytes": bytes })), true).await?;
        saved = Saved {
            sha256, bytes,
            key: r["key"].as_str().ok_or("start: no key")?.to_string(),
            upload_id: r["uploadId"].as_str().ok_or("start: no uploadId")?.to_string(),
            part_size: r["partSize"].as_u64().ok_or("start: no partSize")?,
            urls: r["urls"].as_array().into_iter().flatten()
                .filter_map(|u| Some((u["partNumber"].as_u64()? as u32, u["url"].as_str()?.to_string()))).collect(),
            done: BTreeMap::new(),
        };
        save(&saved)?;
    }

    let total = saved.urls.len();
    let mut f = tokio::fs::File::open(&file).await.map_err(e2s)?;
    let todo: Vec<(u32, String)> = saved.urls.iter().filter(|(n, _)| !saved.done.contains_key(n)).map(|(n, u)| (*n, u.clone())).collect();
    for (n, url) in todo {
        let off = (n as u64 - 1) * saved.part_size;
        if off >= bytes { return Err("server part plan does not fit the file".into()); }
        let mut buf = vec![0u8; saved.part_size.min(bytes - off) as usize];
        f.seek(std::io::SeekFrom::Start(off)).await.map_err(e2s)?;
        f.read_exact(&mut buf).await.map_err(e2s)?;
        let etag = match put_part(&st.client, &url, &buf).await {
            Ok(t) => t,
            Err(PartError::Network) => return Err("network: part upload failed".into()),
            Err(PartError::Dead) => {
                drop_upload(st, &saved, &state_path).await;
                return Err(EXPIRED.into());
            }
        };
        saved.done.insert(n, etag);
        save(&saved)?;
        let _ = app.emit("upload-progress", json!({ "video": video_id, "p": saved.done.len() as f64 / total as f64 }));
    }

    let parts: Vec<Value> = saved.done.iter().map(|(n, e)| json!({ "partNumber": n, "etag": e })).collect();
    let mut body = json!({ "key": saved.key, "uploadId": saved.upload_id, "parts": parts });
    if let Some(c) = clip {
        body["bytes"] = json!(bytes);
        body["clip"] = serde_json::to_value(c).map_err(e2s)?;
    }
    if let Err(e) = api::request(st, "/api/uploads/complete", Some(body), true).await {
        // A 500 on a resumed upload: storage may have closed it already and only the answer got lost.
        let stale = resumed && e.starts_with("http 500");
        if stale || e.starts_with("http 4") {
            drop_upload(st, &saved, &state_path).await;
        }
        return Err(if stale { EXPIRED.into() } else { e });
    }
    let _ = std::fs::remove_file(&state_path);
    Ok(())
}

async fn drop_upload(st: &ApiState, s: &Saved, state_path: &std::path::Path) {
    let _ = api::request(st, "/api/uploads/abort", Some(json!({ "key": s.key, "uploadId": s.upload_id })), true).await;
    let _ = std::fs::remove_file(state_path);
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncWriteExt;

    /// Answers each connection with the next status line, then closes the port (= no internet).
    async fn server(answers: &'static [&'static str]) -> String {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/part", l.local_addr().unwrap());
        tokio::spawn(async move {
            for a in answers {
                let (mut s, _) = l.accept().await.unwrap();
                let _ = s.read(&mut [0u8; 4096]).await;
                let _ = s.write_all(format!("HTTP/1.1 {a}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await;
            }
        });
        url
    }
    #[test]
    fn a_pending_mark_is_no_saved_upload_and_overwrites_none() {
        let p = std::env::temp_dir().join(format!("bloxreel-mark-{}.json", std::process::id()));
        mark_pending(&p).unwrap();
        assert!(serde_json::from_str::<Saved>(&std::fs::read_to_string(&p).unwrap()).is_err());
        std::fs::write(&p, "kept").unwrap();
        mark_pending(&p).unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "kept");
        std::fs::remove_file(&p).unwrap();
    }
    #[tokio::test]
    async fn only_a_refusal_kills_the_upload() {
        let c = reqwest::Client::builder().no_proxy().build().unwrap();
        assert!(matches!(put_part(&c, &server(&["503 Busy", "200 OK\r\nETag: \"a\""]).await, b"x").await, Ok(t) if t == "\"a\""));
        assert!(matches!(put_part(&c, &server(&["403 Forbidden"]).await, b"x").await, Err(PartError::Dead)));
        assert!(matches!(put_part(&c, &server(&[]).await, b"x").await, Err(PartError::Network)));
    }
}
