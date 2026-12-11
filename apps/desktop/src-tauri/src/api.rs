use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

const SERVICE: &str = "app.bloxreel.desktop";

pub struct ApiState {
    pub client: reqwest::Client,
    pub base: String,
    pub install_id: String,
}

impl ApiState {
    pub fn new(base: String, install_id: String) -> Self {
        Self { client: reqwest::Client::new(), base, install_id }
    }
}

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, "device-token").map_err(|e| e.to_string())
}
fn token() -> Option<String> {
    entry().ok()?.get_password().ok()
}

/// The only server routes the app may call (docs/desktop-api.md). Exact match, all POST.
const ROUTES: &[&str] = &[
    "/api/device/start", "/api/device/poll", "/api/me", "/api/videos/reserve", "/api/videos/refund", "/api/videos/recipe",
    "/api/agent/step", "/api/uploads/start", "/api/uploads/complete", "/api/uploads/abort",
];

/// Every call to our server. The token never leaves Rust.
pub async fn request(st: &ApiState, path: &str, body: Option<Value>, auth: bool) -> Result<Value, String> {
    if !ROUTES.contains(&path) {
        return Err("path not allowed".into());
    }
    let mut rb = st.client.post(format!("{}{}", st.base, path)).json(&body.unwrap_or_else(|| json!({})));
    rb = rb.header("X-Install-Id", &st.install_id);
    if auth {
        rb = rb.bearer_auth(token().ok_or("signed_out")?);
    }
    let res = rb.send().await.map_err(|e| format!("network: {e}"))?;
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    if status.as_u16() == 401 && auth {
        if let Ok(e) = entry() {
            let _ = e.delete_credential();
        }
        return Err("signed_out".into());
    }
    if !status.is_success() {
        return Err(format!("http {}: {}", status.as_u16(), text.chars().take(300).collect::<String>()));
    }
    Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
}

#[tauri::command]
pub fn config(st: State<'_, ApiState>) -> Value {
    json!({ "apiBase": st.base, "hasToken": token().is_some() })
}

#[tauri::command]
pub async fn api_call(st: State<'_, ApiState>, path: String, body: Option<Value>) -> Result<Value, String> {
    request(&st, &path, body, true).await
}

#[tauri::command]
pub async fn device_start(app: AppHandle, st: State<'_, ApiState>) -> Result<Value, String> {
    let name = sysinfo::System::host_name().unwrap_or_else(|| "My PC".into());
    let r = request(&st, "/api/device/start", Some(json!({ "installId": st.install_id, "deviceName": name.chars().take(60).collect::<String>() })), false).await?;
    // Only open links on our own origin, never whatever the server string says.
    if let Some(u) = r.get("verificationUrl").and_then(Value::as_str) {
        if u.starts_with(&format!("{}/", st.base)) {
            let _ = app.opener().open_url(u, None::<&str>);
        }
    }
    Ok(r)
}

/// Returns only a status string. On approval the device token goes straight into the OS keychain.
#[tauri::command]
pub async fn device_poll(st: State<'_, ApiState>, device_code: String) -> Result<String, String> {
    let r = request(&st, "/api/device/poll", Some(json!({ "deviceCode": device_code })), false).await?;
    let status = r.get("status").and_then(Value::as_str).unwrap_or("pending").to_string();
    if status == "approved" {
        let t = r.get("deviceToken").and_then(Value::as_str).ok_or("approved without token")?;
        entry()?.set_password(t).map_err(|e| e.to_string())?;
    }
    Ok(status)
}

// shortcut: sign-out only forgets the token locally; a server-side revoke route is not specified yet.
#[tauri::command]
pub fn sign_out() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

pub fn install_id(app: &AppHandle) -> String {
    let dir = app.path().app_data_dir().expect("app data dir");
    let _ = std::fs::create_dir_all(&dir);
    let p = dir.join("install_id");
    std::fs::read_to_string(&p).map(|s| s.trim().to_string()).ok().filter(|s| !s.is_empty()).unwrap_or_else(|| {
        let id = uuid::Uuid::new_v4().to_string();
        let _ = std::fs::write(&p, &id);
        id
    })
}
