mod api;
mod mcp;
mod media;
mod studio_window;
mod upload;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_deep_link::DeepLinkExt;

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Set when the tray or a deep link asks for "Film next week". The webview takes it once it has loaded,
/// so a cold start from a link is not lost. The UI applies the same guards as its button.
#[derive(Default)]
struct PendingFilm(AtomicBool);

#[tauri::command]
fn take_film_week(s: tauri::State<PendingFilm>) -> bool {
    s.0.swap(false, Ordering::SeqCst)
}

/// Tray Quit and the window's close button: while a batch runs the webview asks first.
fn ask_quit(app: &AppHandle) {
    show_main(app);
    QUIT_HEARD.store(false, Ordering::SeqCst);
    let _ = app.emit("quit-asked", ());
    // A hung or crashed webview cannot ask anybody: Quit must still quit.
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(3));
        if !QUIT_HEARD.load(Ordering::SeqCst) {
            app.exit(0);
        }
    });
}

static QUIT_HEARD: AtomicBool = AtomicBool::new(false);
#[tauri::command]
fn quit_ack() {
    QUIT_HEARD.store(true, Ordering::SeqCst);
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

fn request_film_week(app: &AppHandle) {
    app.state::<PendingFilm>().0.store(true, Ordering::SeqCst);
    show_main(app);
    let _ = app.emit("film-week", ());
}

/// Only the bare `bloxreel://film-week` is accepted. Any other host, path, query or fragment is ignored.
fn is_film_week(url: &str) -> bool {
    url.strip_prefix("bloxreel://").is_some_and(|r| r.trim_end_matches('/') == "film-week")
}

#[cfg(test)]
mod tests {
    use super::is_film_week;
    #[test]
    fn film_week_url_strict() {
        assert!(is_film_week("bloxreel://film-week"));
        assert!(is_film_week("bloxreel://film-week/"));
        for bad in ["bloxreel://film-week?x=1", "bloxreel://film-week/x", "bloxreel://other", "https://film-week", "bloxreel://film-weeks", "bloxreel://"] {
            assert!(!is_film_week(bad), "{bad}");
        }
    }
}

/// Free-trial preview player. Content protection = SetWindowDisplayAffinity (WDA_EXCLUDEFROMCAPTURE)
/// on Windows 10 2004+, NSWindowSharingNone on macOS: screen recorders get a blank window.
/// verify: Windows build behaviour per release (BACKEND.md section 7).
// async: a sync command that builds a window deadlocks WebView2 on Windows.
#[tauri::command]
async fn open_preview(app: AppHandle, query: String) -> Result<(), String> {
    if query.is_empty() || !query.chars().all(|c| c.is_ascii_alphanumeric() || "%-._~".contains(c)) {
        return Err("bad preview query".into());
    }
    if let Some(w) = app.get_webview_window("preview") {
        let mut url = w.url().map_err(|e| e.to_string())?;
        url.set_query(Some(&format!("preview={query}")));
        w.navigate(url).map_err(|e| e.to_string())?;
        let _ = w.unminimize();
        let _ = w.show();
        return w.set_focus().map_err(|e| e.to_string());
    }
    WebviewWindowBuilder::new(&app, "preview", WebviewUrl::App(format!("index.html?preview={query}").into()))
        .title("BloxReel preview")
        .inner_size(360.0, 680.0)
        .content_protected(true)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// The dashboard on our own server, never an address from the page.
#[tauri::command]
fn open_site(app: AppHandle, st: tauri::State<'_, api::ApiState>) -> Result<(), String> {
    tauri_plugin_opener::OpenerExt::opener(&app).open_url(format!("{}/app", st.base), None::<&str>).map_err(|e| e.to_string())
}

pub fn run() {
    // Empty counts as unset: CI sets the variable even when the repo has no value for it.
    let set = |s: &String| !s.is_empty();
    let base = api::base_url(std::env::var("BLOXREEL_API").ok().filter(set), option_env!("BLOXREEL_API").map(String::from).filter(set), cfg!(debug_assertions));

    tauri::Builder::default()
        // Must be first. With the "deep-link" feature a second launch's URL is forwarded to on_open_url.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            media::log("BloxReel was started a second time: showing the open window");
            show_main(app)
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .manage(media::Jobs::default())
        .manage(PendingFilm::default())
        .setup(move |app| {
            let h = app.handle();
            media::init_log(h);
            media::log(&format!("BloxReel {} started", env!("CARGO_PKG_VERSION")));
            media::sweep_leftovers(h); // before the UI: nothing is filming yet
            let st = api::ApiState::new(base.clone(), api::install_id(h));
            let test_mode = st.test_mode;
            app.manage(st);
            let dl = h.clone();
            h.deep_link().on_open_url(move |e| {
                if e.urls().iter().any(|u| is_film_week(u.as_str())) {
                    request_film_week(&dl);
                }
            });
            // A link that started the app was emitted before this listener existed.
            if h.deep_link().get_current().ok().flatten().is_some_and(|urls| urls.iter().any(|u| is_film_week(u.as_str()))) {
                request_film_week(h);
            }
            // shortcut: dev builds register the scheme at runtime; installers register it from tauri.conf.json.
            #[cfg(all(debug_assertions, any(windows, target_os = "linux")))]
            if !test_mode {
                let _ = h.deep_link().register_all();
            }
            app.manage(mcp::load_templates(h));

            let show = MenuItem::with_id(app, "show", "Open BloxReel", true, None::<&str>)?;
            let film = MenuItem::with_id(app, "film", "Film next week", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = if test_mode { Menu::with_items(app, &[&show, &quit])? } else { Menu::with_items(app, &[&film, &show, &quit])? };
            TrayIconBuilder::new()
                .icon(app.default_window_icon().expect("window icon").clone())
                .tooltip("BloxReel")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "show" => show_main(app),
                    "film" => request_film_week(app),
                    "quit" => if media::batch_running() { ask_quit(app) } else { app.exit(0) },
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
                    if media::batch_running() { ask_quit(w.app_handle()) } else { let _ = w.hide(); }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            api::config, api::api_call, api::device_start, api::device_poll, api::sign_out,
            mcp::studio_status, mcp::mcp_connect, mcp::mcp_call, mcp::director_run, mcp::trigger_run, mcp::studio_press,
            media::work_dir, media::ffmpeg_run, media::ffmpeg_cancel, media::ffprobe,
            media::import_clip, media::free_space_gb, media::remove_files, media::read_jpegs, media::save_voice, media::log_error,
            media::copy_problem_report, media::local_video, media::keep_awake, media::ffmpeg_check, media::pending_uploads, quit, quit_ack,
            media::gray_frame, studio_window::studio_restore,
            upload::upload_video, open_preview, open_site, take_film_week,
        ])
        .build(tauri::generate_context!())
        .expect("error while building BloxReel")
        .run(|app, event| match event {
            // The tray keeps the app alive: only an explicit app.exit(code) (tray Quit) may end it.
            tauri::RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => show_main(app),
            tauri::RunEvent::Exit => media::log("BloxReel closed"),
            _ => {
                let _ = app;
            }
        });
}
