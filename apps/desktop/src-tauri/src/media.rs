//! ffmpeg/ffprobe run as bundled sidecars (see ../../README.md). No shell, fixed binaries.
use serde_json::json;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{path::BaseDirectory, AppHandle, Emitter, Manager, State};
use tauri_plugin_shell::{process::{CommandChild, CommandEvent}, ShellExt};

#[derive(Default)]
pub struct Jobs(Mutex<HashMap<String, CommandChild>>);

fn e2s<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

pub fn work_dir_path(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(e2s)?.join("work");
    std::fs::create_dir_all(d.join("assets")).map_err(e2s)?;
    Ok(d)
}

/// Clips, renders and upload state live here (also the only folder the asset protocol may serve).
#[tauri::command]
pub fn work_dir(app: AppHandle) -> Result<String, String> {
    Ok(work_dir_path(&app)?.to_string_lossy().into_owned())
}

struct Tidy(PathBuf);
impl Drop for Tidy {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Windows refuses a command line over 32,767 letters, so a long filter graph goes through a file.
fn long_graph(mut args: Vec<String>, dir: &std::path::Path) -> Result<(Vec<String>, Option<PathBuf>), String> {
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let Some(i) = args.iter().position(|a| a == "-filter_complex").filter(|i| args.get(i + 1).is_some_and(|g| g.len() > 8000)) else {
        return Ok((args, None));
    };
    let file = dir.join(format!("graph-{}-{}.txt", std::process::id(), N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    std::fs::write(&file, &args[i + 1]).map_err(e2s)?;
    args[i] = "-/filter_complex".into();
    args[i + 1] = file.to_string_lossy().into_owned();
    Ok((args, Some(file)))
}

/// ffmpeg and ffprobe answered `-version` since the app started and nothing failed to start since.
static FFMPEG_OK: AtomicBool = AtomicBool::new(false);

/// The sentence for a program the system would not start (antivirus: os error 2, 5, 225, 1260, 4551). 112 is a full disk.
/// studio.ts knows both by their words.
fn blocked(name: &str, e: impl std::fmt::Display) -> String {
    FFMPEG_OK.store(false, Ordering::SeqCst);
    let e = e.to_string();
    log(&format!("{name} did not start: {e}"));
    if e.contains("os error 112") {
        return format!("No space left ({e})");
    }
    if cfg!(target_os = "macos") {
        return format!("Your Mac blocked {name}. Allow it in System Settings > Privacy & Security, or reinstall BloxReel. No video was used up.");
    }
    let file = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    let dir = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.display().to_string())).unwrap_or_default();
    format!("Your antivirus or Windows blocked {file} in {dir}. Allow it in Windows Security > Protection history, or reinstall BloxReel. No video was used up.")
}

/// Asked before a credit is reserved.
#[tauri::command]
pub async fn ffmpeg_check(app: AppHandle) -> Result<(), String> {
    if FFMPEG_OK.load(Ordering::SeqCst) {
        return Ok(());
    }
    for name in ["ffmpeg", "ffprobe"] {
        let out = app.shell().sidecar(name).map_err(|e| blocked(name, e))?.args(["-version"]).output().await.map_err(|e| blocked(name, e))?;
        if !out.status.success() {
            return Err(blocked(name, format!("-version ended with {:?}", out.status.code())));
        }
    }
    FFMPEG_OK.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn ffmpeg_run(app: AppHandle, jobs: State<'_, Jobs>, job: String, args: Vec<String>, total_s: f64) -> Result<(), String> {
    let (args, graph) = long_graph(args, &work_dir_path(&app)?)?;
    let _tidy = graph.map(Tidy);
    let mut cmd = app.shell().sidecar("ffmpeg").map_err(|e| blocked("ffmpeg", e))?.args(args);
    // drawtext gets the bare name "font.ttf": on Windows it silently uses another font when the path has non-ASCII letters.
    if let Ok(d) = app.path().resolve("assets/fonts", BaseDirectory::Resource) {
        // A process cannot start in a \\?\ folder.
        let d = d.to_string_lossy();
        let d = PathBuf::from(d.strip_prefix(r"\\?\").unwrap_or(&d));
        if d.is_dir() {
            cmd = cmd.current_dir(d);
        }
    }
    let (mut rx, child) = cmd.spawn().map_err(|e| blocked("ffmpeg", e))?;
    jobs.0.lock().unwrap().insert(job.clone(), child);
    let (mut err, mut code) = (String::new(), None);
    while let Some(ev) = rx.recv().await {
        match ev {
            CommandEvent::Stdout(b) => {
                for l in String::from_utf8_lossy(&b).lines() {
                    if let Some(us) = l.strip_prefix("out_time_us=").and_then(|v| v.parse::<f64>().ok()) {
                        let _ = app.emit("ffmpeg-progress", json!({ "job": job, "p": (us / 1e6 / total_s.max(0.1)).min(1.0) }));
                    }
                }
            }
            CommandEvent::Stderr(b) => {
                err.push_str(&String::from_utf8_lossy(&b));
                if err.len() > 4000 {
                    err = err.chars().skip(err.chars().count() - 4000).collect();
                }
            }
            CommandEvent::Terminated(p) => {
                code = p.code;
                break;
            }
            CommandEvent::Error(e) => {
                err = e;
                break;
            }
            _ => {}
        }
    }
    jobs.0.lock().unwrap().remove(&job);
    // code None = we killed it (Cancel)
    if code == Some(0) { return Ok(()); }
    let e = format!("ffmpeg failed ({code:?}): {err}");
    log(&e);
    Err(e)
}

#[tauri::command]
pub fn ffmpeg_cancel(jobs: State<'_, Jobs>, job: String) {
    if let Some(c) = jobs.0.lock().unwrap().remove(&job) {
        let _ = c.kill();
    }
}

/// One frame as 64x36 gray pixels, for the check that Studio really drew the game (frames.ts). Only files of the work folder.
#[tauri::command]
pub async fn gray_frame(app: AppHandle, path: String, at_s: f64) -> Result<Vec<u8>, String> {
    let file = in_work(&app, &path).ok_or("not a work file")?;
    let at = format!("{:.3}", if at_s.is_finite() { at_s.max(0.0) } else { 0.0 });
    let out = app.shell().sidecar("ffmpeg").map_err(|e| blocked("ffmpeg", e))?
        .args(["-hide_banner", "-loglevel", "error", "-ss", &at, "-i", &file.to_string_lossy(), "-frames:v", "1", "-vf", "scale=64:36", "-pix_fmt", "gray", "-f", "rawvideo", "-"])
        .set_raw_out(true).output().await.map_err(|e| blocked("ffmpeg", e))?;
    if out.status.success() && out.stdout.len() == 64 * 36 { Ok(out.stdout) } else { Err("no frame".into()) }
}

/// Returns ffprobe's JSON (format + streams) as a string.
#[tauri::command]
pub async fn ffprobe(app: AppHandle, path: String) -> Result<String, String> {
    let (mut rx, _child) = app.shell().sidecar("ffprobe").map_err(|e| blocked("ffprobe", e))?
        .args(["-v", "error", "-print_format", "json", "-show_format", "-show_streams", &path]).spawn().map_err(|e| blocked("ffprobe", e))?;
    let (mut out, mut err, mut code) = (Vec::new(), Vec::new(), None);
    while let Some(ev) = rx.recv().await {
        match ev {
            CommandEvent::Stdout(b) => out.extend(b),
            CommandEvent::Stderr(b) => err.extend(b),
            CommandEvent::Terminated(p) => {
                code = p.code;
                break;
            }
            _ => {}
        }
    }
    if code == Some(0) { return Ok(String::from_utf8_lossy(&out).into_owned()); }
    let err = String::from_utf8_lossy(&err);
    let tail: String = err.trim().chars().rev().take(300).collect::<Vec<_>>().into_iter().rev().collect();
    Err(format!("ffprobe failed ({code:?}) on {path}: {tail}"))
}

fn uuid_ok(s: &str) -> bool {
    s.len() == 36 && s.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// Canonical path of `p` if it is an existing file inside the work folder.
fn in_work(app: &AppHandle, p: &str) -> Option<PathBuf> {
    let work = std::fs::canonicalize(work_dir_path(app).ok()?).ok()?;
    std::fs::canonicalize(p).ok().filter(|f| f.starts_with(&work) && f.is_file())
}

static BATCH: AtomicBool = AtomicBool::new(false);
pub fn batch_running() -> bool {
    BATCH.load(Ordering::SeqCst)
}

/// Stops the PC from sleeping during a batch. The Windows state is per thread, so this must stay a plain
/// sync command: Tauri runs those on the main thread.
#[tauri::command]
pub fn keep_awake(on: bool) {
    BATCH.store(on, Ordering::SeqCst);
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn SetThreadExecutionState(flags: u32) -> u32;
        }
        const ES_CONTINUOUS: u32 = 0x8000_0000;
        const ES_SYSTEM_REQUIRED: u32 = 0x0000_0001;
        unsafe { SetThreadExecutionState(if on { ES_CONTINUOUS | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS }) };
    }
    // shortcut: nothing elsewhere (the Mac test kit already runs caffeinate); add IOKit when the Mac app ships.
    #[cfg(not(windows))]
    let _ = on;
}

/// Deletes what a killed batch left behind: clips, upload states and renders. Best effort.
/// A finished render whose upload started under 24 h ago stays, with its state: the app sends the rest (pending_uploads).
pub fn sweep_leftovers(app: &AppHandle) {
    if let Ok(d) = work_dir_path(app) {
        sweep(&d);
    }
}
/// (video id, finished render) of every upload that can still be resumed. A state file only exists for a complete render.
fn resumable(work: &std::path::Path) -> Vec<(String, PathBuf)> {
    std::fs::read_dir(work.join("uploads")).into_iter().flatten().flatten().filter_map(|e| {
        let young = e.metadata().and_then(|m| m.modified()).ok()?.elapsed().map_or(true, |a| a.as_secs() < 24 * 3600);
        let id = e.file_name().to_string_lossy().strip_suffix("-final.json")?.to_string();
        let video = work.join(format!("{id}-final.mp4"));
        (young && uuid_ok(&id) && video.is_file()).then_some((id, video))
    }).collect()
}
fn sweep(work: &std::path::Path) {
    let keep: Vec<PathBuf> = resumable(work).into_iter().flat_map(|(id, video)| [work.join("uploads").join(format!("{id}-final.json")), video]).collect();
    let files = |d: PathBuf| std::fs::read_dir(d).into_iter().flatten().flatten().map(|e| e.path());
    let finals = files(work.to_path_buf()).filter(|p| {
        let n = p.file_name().unwrap_or_default().to_string_lossy().into_owned();
        n.ends_with("-final.mp4") || n.ends_with("-voice.mp3") || (n.starts_with("graph-") && n.ends_with(".txt"))
    });
    for p in files(work.join("clips")).chain(files(work.join("uploads"))).chain(finals).filter(|p| !keep.contains(p)) {
        let _ = std::fs::remove_file(p);
    }
}

#[derive(serde::Serialize)]
pub struct Pending {
    #[serde(rename = "videoId")]
    video_id: String,
    path: String,
}

#[tauri::command]
pub fn pending_uploads(app: AppHandle) -> Result<Vec<Pending>, String> {
    Ok(resumable(&work_dir_path(&app)?).into_iter().map(|(video_id, p)| Pending { video_id, path: p.to_string_lossy().into_owned() }).collect())
}

/// Studio saves recordings in its own tmp-capture-storage folder and deletes the previous one when a new capture starts,
/// so each one is copied into the work folder right after it stops. Returns the new path.
#[tauri::command]
pub async fn import_clip(app: AppHandle, id: String, src: String) -> Result<String, String> {
    if !uuid_ok(&id) {
        return Err("bad clip id".into());
    }
    let src = std::fs::canonicalize(&src).map_err(e2s)?;
    let ext = src.extension().and_then(|e| e.to_str()).map(str::to_lowercase).unwrap_or_default();
    if !["mp4", "mov", "webm", "mkv"].contains(&ext.as_str()) || !src.components().any(|c| c.as_os_str() == "tmp-capture-storage") {
        return Err("not a Studio recording".into());
    }
    let dir = work_dir_path(&app)?.join("clips");
    std::fs::create_dir_all(&dir).map_err(e2s)?;
    let dst = dir.join(format!("{id}-raw.{ext}"));
    let d2 = dst.clone();
    tokio::task::spawn_blocking(move || std::fs::copy(&src, &d2).map(|_| ())).await.map_err(e2s)?.map_err(e2s)?;
    Ok(dst.to_string_lossy().into_owned())
}

/// Free GB on the disk that holds the work folder (longest matching mount point).
#[tauri::command(async)]
pub fn free_space_gb(app: AppHandle) -> Result<f64, String> {
    let work = work_dir_path(&app)?;
    let disks = sysinfo::Disks::new_with_refreshed_list();
    let best = disks.list().iter().filter(|d| work.starts_with(d.mount_point())).max_by_key(|d| d.mount_point().as_os_str().len());
    // Unknown disk: do not block the user on a guess.
    Ok(best.map_or(1e9, |d| d.available_space() as f64 / 1e9))
}

/// Deletes only files inside the work folder; missing ones are ignored.
#[tauri::command]
pub fn remove_files(app: AppHandle, paths: Vec<String>) {
    for p in paths {
        if let Some(f) = in_work(&app, &p) {
            let _ = std::fs::remove_file(f);
        }
    }
}

fn b64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= c.len() { s.push(T[(n >> (18 - 6 * i) & 63) as usize] as char) } else { s.push('=') }
        }
    }
    s
}

/// The voice our server recorded for one video, as a file ffmpeg can read.
#[tauri::command]
pub fn save_voice(app: AppHandle, id: String, bytes: Vec<u8>) -> Result<String, String> {
    if !uuid_ok(&id) || bytes.is_empty() || bytes.len() > 4 * 1024 * 1024 {
        return Err("not a voice".into());
    }
    let file = work_dir_path(&app)?.join(format!("{id}-voice.mp3"));
    std::fs::write(&file, bytes).map_err(e2s)?;
    Ok(file.to_string_lossy().into_owned())
}

/// Small .jpg frames inside the work folder (max 200 KB each) as base64 strings.
#[tauri::command]
pub fn read_jpegs(app: AppHandle, paths: Vec<String>) -> Result<Vec<String>, String> {
    paths.iter().map(|p| {
        let f = in_work(&app, p).filter(|f| f.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("jpg"))).ok_or("not a work jpg")?;
        let bytes = std::fs::read(f).map_err(e2s)?;
        if bytes.len() > 200 * 1024 { return Err("jpg too big".to_string()); }
        Ok(b64(&bytes))
    }).collect()
}

static LOG: OnceLock<PathBuf> = OnceLock::new();

/// Call once at start: log() has no AppHandle, so errors and panics anywhere can use it.
pub fn init_log(app: &AppHandle) {
    if let Ok(d) = work_dir_path(app) {
        let _ = LOG.set(d.join("bloxreel.log"));
    }
    let old = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |p| {
        log(&format!("crash: {p}"));
        old(p);
    }));
}

/// No home folder, no tokens, no signed links: this text gets pasted into chats.
fn redact(s: &str, home: &str) -> String {
    let mut s = s.to_string();
    if home.len() > 3 {
        for h in [home.replace('\\', "\\\\"), home.to_string(), home.replace('\\', "/")] {
            s = s.replace(&h, "~");
        }
    }
    for (re, to) in [
        (r"(?i)(?:[A-Z]:)?[\\/]+Users[\\/]+[^\\/\s\x22']+", "~"),
        (r"(?i)bearer\s+\S+", "[hidden]"),
        (r"sk-[A-Za-z0-9_-]{8,}", "[hidden]"),
        (r"(https?://[^\s\x22'?]+)\?[^\s\x22']+", "$1?[hidden]"),
        (r"[A-Za-z0-9_+-]{40,}", "[hidden]"),
    ] {
        s = regex::Regex::new(re).unwrap().replace_all(&s, to).into_owned();
    }
    s
}
fn redact_here(s: &str) -> String {
    redact(s, &std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default())
}

/// stderr plus work/bloxreel.log (reset when over 1 MB).
pub fn log(msg: &str) {
    use std::io::Write;
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs()) % 86400;
    let line = format!("{:02}:{:02}:{:02}Z {}", t / 3600, t / 60 % 60, t % 60, redact_here(&msg.chars().take(2000).collect::<String>()));
    eprintln!("{line}");
    let Some(p) = LOG.get() else { return };
    if std::fs::metadata(p).is_ok_and(|m| m.len() > 1_000_000) {
        let _ = std::fs::remove_file(p);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
        let _ = writeln!(f, "{line}");
    }
}

#[tauri::command]
pub fn log_error(msg: String) {
    log(&msg);
}

fn to_clipboard(text: &str) -> Result<(), String> {
    use std::io::Write;
    let mut c = std::process::Command::new(if cfg!(windows) { "clip" } else { "pbcopy" });
    c.env("LC_CTYPE", "UTF-8").stdin(std::process::Stdio::piped());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000); // no console flash
    // clip reads UTF-16 when it starts with a byte order mark; pbcopy reads UTF-8.
    let bytes = if cfg!(windows) { std::iter::once(0xFEFF).chain(text.encode_utf16()).flat_map(u16::to_le_bytes).collect() } else { text.as_bytes().to_vec() };
    let mut p = c.spawn().map_err(e2s)?;
    p.stdin.take().ok_or("no stdin")?.write_all(&bytes).map_err(e2s)?;
    if p.wait().map_err(e2s)?.success() { Ok(()) } else { Err("clipboard refused".into()) }
}

/// Copies version, system and the last 100 log lines. Done here, not in the webview: Safari refuses a copy after an await.
#[tauri::command(async)]
pub fn copy_problem_report(st: State<'_, crate::api::ApiState>) -> Result<(), String> {
    let log = LOG.get().and_then(|p| std::fs::read(p).ok()).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
    let lines: Vec<&str> = log.lines().collect();
    let tail = redact_here(&lines[lines.len().saturating_sub(100)..].join("\n"));
    to_clipboard(&format!(
        "BloxReel problem report\nVersion: {}{}\nSystem: {} ({})\nStudio open: {}\n\nLast log lines:\n{}\n",
        env!("CARGO_PKG_VERSION"), if st.test_mode { " (test kit)" } else { "" },
        sysinfo::System::long_os_version().unwrap_or_default(), std::env::consts::ARCH, crate::mcp::studio_running(),
        if tail.is_empty() { "(empty)" } else { &tail },
    ))
}

/// Test kit only: the finished video sits in the user's BloxReel video folder. Returns its path, playable in the webview.
#[tauri::command(async)]
pub fn local_video(app: AppHandle, st: State<'_, crate::api::ApiState>, file: String, action: String) -> Result<String, String> {
    use tauri_plugin_opener::OpenerExt;
    let p = PathBuf::from(&file);
    let ours = p.is_absolute() && p.extension().is_some_and(|e| e == "mp4") && p.parent().and_then(|d| d.file_name()).is_some_and(|d| d == "BloxReel");
    if !st.test_mode || !ours || !p.is_file() {
        return Err("The video file is not there anymore. Look in your BloxReel videos folder.".into());
    }
    match action.as_str() {
        "play" => app.asset_protocol_scope().allow_file(&p).map_err(e2s)?,
        "open" => app.opener().open_path(file.clone(), None::<&str>).map_err(e2s)?,
        "reveal" => app.opener().reveal_item_in_dir(&p).map_err(e2s)?,
        _ => return Err("bad action".into()),
    }
    Ok(file)
}

#[cfg(test)]
mod tests {
    #[test]
    fn long_graphs_go_through_a_file() {
        let dir = std::env::temp_dir();
        let run = |g: &str| super::long_graph(["-i", "a.mp4", "-filter_complex", g, "o.mp4"].map(String::from).to_vec(), &dir).unwrap();
        assert!(run("[0:v]null[v]").1.is_none());
        let (args, file) = run(&"x".repeat(9000));
        let file = file.unwrap();
        assert_eq!((args[2].as_str(), args[3].as_str()), ("-/filter_complex", file.to_str().unwrap()));
        assert_eq!(std::fs::read_to_string(&file).unwrap().len(), 9000);
        std::fs::remove_file(file).unwrap();
    }

    #[test]
    fn report_text_has_no_private_parts() {
        let r = |s: &str| super::redact(s, "/Users/cool dog");
        assert_eq!(r("open /Users/cool dog/Movies/a.mp4 failed"), "open ~/Movies/a.mp4 failed");
        assert_eq!(super::redact(r#"C:\\Users\\It B\\x and C:\Users\It B\y C:/Users/It B/z"#, r"C:\Users\It B"), r#"~\\x and ~\y ~/z"#);
        assert_eq!(r("/Users/other/x"), "~/x");
        assert_eq!(r("Authorization: Bearer abc.def"), "Authorization: [hidden]");
        assert_eq!(r("PUT https://a.b/c/d.mp4?sig=1&x=2 403"), "PUT https://a.b/c/d.mp4?[hidden] 403");
        assert_eq!(r("key sk-fake12345 bad"), "key [hidden] bad");
        assert_eq!(r("video 32665d22-1111-2222-3333-444455556666 ok"), "video 32665d22-1111-2222-3333-444455556666 ok");
    }
    #[test]
    fn sweep_removes_only_leftovers() {
        let work = std::env::temp_dir().join(format!("bloxreel-sweep-{}", std::process::id()));
        for d in ["clips", "uploads", "assets"] {
            std::fs::create_dir_all(work.join(d)).unwrap();
        }
        let gone = ["clips/a-raw.mp4", "clips/a-1.jpg", "uploads/v-final.json", "v-final.mp4", "v-voice.mp3", "graph-1-0.txt"];
        let kept = ["bloxreel.log", "assets/x-final.mp4", "other.mp4"];
        for f in gone.iter().chain(&kept) {
            std::fs::write(work.join(f), "x").unwrap();
        }
        let id = "11111111-1111-4111-8111-111111111111";
        let resume = [format!("uploads/{id}-final.json"), format!("{id}-final.mp4")];
        for f in &resume {
            std::fs::write(work.join(f), "x").unwrap();
        }
        super::sweep(&work);
        assert!(resume.iter().all(|f| work.join(f).exists()), "a young upload is resumed");
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(25 * 3600);
        std::fs::File::options().write(true).open(work.join(&resume[0])).unwrap().set_modified(old).unwrap();
        super::sweep(&work);
        assert!(resume.iter().all(|f| !work.join(f).exists()));
        assert!(gone.iter().all(|f| !work.join(f).exists()));
        assert!(kept.iter().all(|f| work.join(f).exists()));
        std::fs::remove_dir_all(work).unwrap();
    }
    #[test]
    fn base64_matches_known_values() {
        assert_eq!(super::b64(b""), "");
        assert_eq!(super::b64(b"f"), "Zg==");
        assert_eq!(super::b64(b"fo"), "Zm8=");
        assert_eq!(super::b64(b"foo"), "Zm9v");
        assert_eq!(super::b64(b"foobar"), "Zm9vYmFy");
    }
}
