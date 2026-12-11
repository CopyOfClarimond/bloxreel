mod api;
mod mcp;
mod media;
mod upload;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Free-trial preview player. Content protection = SetWindowDisplayAffinity (WDA_EXCLUDEFROMCAPTURE)
/// on Windows 10 2004+, NSWindowSharingNone on macOS: screen recorders get a blank window.
/// verify: Windows build behaviour per release (BACKEND.md section 7).
#[tauri::command]
fn open_preview(app: AppHandle, query: String) -> Result<(), String> {
    if query.is_empty() || !query.chars().all(|c| c.is_ascii_alphanumeric() || "%-._~".contains(c)) {
        return Err("bad preview query".into());
    }
    if let Some(w) = app.get_webview_window("preview") {
        let _ = w.close();
    }
    WebviewWindowBuilder::new(&app, "preview", WebviewUrl::App(format!("index.html?preview={query}").into()))
        .title("BloxReel preview")
        .inner_size(360.0, 680.0)
        .content_protected(true)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn run() {
    let base = std::env::var("BLOXREEL_API").ok().or(option_env!("BLOXREEL_API").map(String::from))
        .unwrap_or_else(|| "http://localhost:3100".into()).trim_end_matches('/').to_string();

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .manage(media::Jobs::default())
        .setup(move |app| {
            let h = app.handle();
            app.manage(api::ApiState::new(base.clone(), api::install_id(h)));
            app.manage(mcp::load_templates(h));

            let show = MenuItem::with_id(app, "show", "Open BloxReel", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().expect("window icon").clone())
                .tooltip("BloxReel")
                .menu(&Menu::with_items(app, &[&show, &quit])?)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "show" => show_main(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, e| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        // Closing the small window only hides it; the tray keeps the app (and any running batch) alive.
        .on_window_event(|w, e| {
            if let WindowEvent::CloseRequested { api, .. } = e {
                if w.label() == "main" {
                    api.prevent_close();
                    let _ = w.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            api::config, api::api_call, api::device_start, api::device_poll, api::sign_out,
            mcp::studio_status, mcp::mcp_connect, mcp::mcp_call, mcp::director_run,
            media::work_dir, media::ffmpeg_run, media::ffmpeg_cancel, media::ffprobe, media::asset_path,
            upload::upload_video, open_preview,
        ])
        .run(tauri::generate_context!())
        .expect("error while running BloxReel");
}
