//! Resumable multipart upload (docs/desktop-api.md: uploads/start, complete, abort).
//! The signed URLs, upload id and finished ETags are kept on disk, so a killed app, a sleeping PC
//! or dropped Wi-Fi re-sends only the missing parts. URLs last 1 h; after that the upload is aborted and restarted.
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
    last: bool,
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

fn is_uuid(s: &str) -> bool {
    s.len() == 36 && s.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// kind "final": the edited video. kind "clip": a raw recording; `clip` is then required (its id is the
/// moment id the recipe uses as clipId; last=true on a trial's final clip makes the server render).
#[tauri::command]
pub async fn upload_video(app: AppHandle, st: State<'_, ApiState>, video_id: String, kind: String, path: String, clip: Option<ClipMeta>) -> Result<(), String> {
    if !is_uuid(&video_id) || !["clip", "final"].contains(&kind.as_str()) || (kind == "clip") != clip.is_some() {
        return Err("bad upload arguments".into());
    }
    if clip.as_ref().is_some_and(|c| !is_uuid(&c.id)) {
        return Err("bad clip id".into());
    }
    let work = work_dir_path(&app)?;
    let file = std::fs::canonicalize(&path).map_err(e2s)?;
    if !file.starts_with(std::fs::canonicalize(&work).map_err(e2s)?) {
        return Err("file must be inside the work folder".into());
    }
    let bytes = std::fs::metadata(&file).map_err(e2s)?.len();
    let sha256 = { let f = file.clone(); tokio::task::spawn_blocking(move || sha_file(&f)).await.map_err(e2s)?? };

    std::fs::create_dir_all(work.join("uploads")).map_err(e2s)?;
    let label = clip.as_ref().map(|c| c.id.clone()).unwrap_or_else(|| "final".into());
    let state_path = work.join("uploads").join(format!("{video_id}-{label}.json"));
    let save = |s: &Saved| std::fs::write(&state_path, serde_json::to_string(s).unwrap()).map_err(e2s);
    let mut saved: Saved = std::fs::read_to_string(&state_path).ok().and_then(|s| serde_json::from_str(&s).ok())
        .filter(|s: &Saved| s.sha256 == sha256 && s.bytes == bytes && !s.upload_id.is_empty()).unwrap_or_default();
    let resumed = !saved.upload_id.is_empty();

    if !resumed {
        let r = api::request(&st, "/api/uploads/start", Some(json!({ "videoId": video_id, "kind": kind, "bytes": bytes })), true).await?;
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
        let mut etag = None;
        for attempt in 0..4u64 {
            // Plain client call: signed R2 URLs never get our bearer token.
            if let Ok(r) = st.client.put(&url).header("Content-Type", "video/mp4").body(buf.clone()).send().await {
                if r.status().is_success() {
                    etag = r.headers().get("etag").and_then(|v| v.to_str().ok()).map(str::to_string);
                    break;
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(1 << attempt)).await;
        }
        let Some(etag) = etag else {
            // Dead URLs (expired) or a dead network: drop this upload so the next try starts clean.
            let _ = api::request(&st, "/api/uploads/abort", Some(json!({ "key": saved.key, "uploadId": saved.upload_id })), true).await;
            let _ = std::fs::remove_file(&state_path);
            return Err(if resumed { "upload expired, retry to restart it".into() } else { "part upload failed after retries".into() });
        };
        saved.done.insert(n, etag);
        save(&saved)?;
        let _ = app.emit("upload-progress", json!({ "video": video_id, "p": saved.done.len() as f64 / total as f64 }));
    }

    let parts: Vec<Value> = saved.done.iter().map(|(n, e)| json!({ "partNumber": n, "etag": e })).collect();
    let mut body = json!({ "key": saved.key, "uploadId": saved.upload_id, "parts": parts });
    if let Some(c) = &clip {
        body["bytes"] = json!(bytes);
        body["clip"] = serde_json::to_value(c).map_err(e2s)?;
    }
    api::request(&st, "/api/uploads/complete", Some(body), true).await?;
    let _ = std::fs::remove_file(&state_path);
    Ok(())
}
