//! ffmpeg/ffprobe run as bundled sidecars (see ../../README.md). No shell, fixed binaries.
use serde_json::json;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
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

#[tauri::command]
pub async fn ffmpeg_run(app: AppHandle, jobs: State<'_, Jobs>, job: String, args: Vec<String>, total_s: f64) -> Result<(), String> {
    let (mut rx, child) = app.shell().sidecar("ffmpeg").map_err(e2s)?.args(args).spawn().map_err(e2s)?;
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
    if code == Some(0) { Ok(()) } else { Err(format!("ffmpeg failed ({code:?}): {err}")) }
}

#[tauri::command]
pub fn ffmpeg_cancel(jobs: State<'_, Jobs>, job: String) {
    if let Some(c) = jobs.0.lock().unwrap().remove(&job) {
        let _ = c.kill();
    }
}

/// Returns ffprobe's JSON (format + streams) as a string.
#[tauri::command]
pub async fn ffprobe(app: AppHandle, path: String) -> Result<String, String> {
    let (mut rx, _child) = app.shell().sidecar("ffprobe").map_err(e2s)?
        .args(["-v", "error", "-print_format", "json", "-show_format", "-show_streams", &path]).spawn().map_err(e2s)?;
    let (mut out, mut code) = (Vec::new(), None);
    while let Some(ev) = rx.recv().await {
        match ev {
            CommandEvent::Stdout(b) => out.extend(b),
            CommandEvent::Terminated(p) => {
                code = p.code;
                break;
            }
            _ => {}
        }
    }
    if code == Some(0) { Ok(String::from_utf8_lossy(&out).into_owned()) } else { Err(format!("ffprobe failed ({code:?})")) }
}

/// Font / music / pop sfx for the edit. shortcut: nothing downloads them yet (asset pack route not built);
/// they must be placed in <work>/assets by hand until then.
#[tauri::command]
pub fn asset_path(app: AppHandle, name: String) -> Result<String, String> {
    if name.contains(['/', '\\']) || name.contains("..") {
        return Err("bad asset name".into());
    }
    let p = work_dir_path(&app)?.join("assets").join(&name);
    if p.exists() { Ok(p.to_string_lossy().into_owned()) } else { Err(format!("asset missing: {name}")) }
}
