use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

const SERVICE: &str = "app.bloxreel.desktop";

/// The local test kit (apps/desktop/localtest). Only this exact address switches test mode on.
pub const TEST_BASE: &str = "http://127.0.0.1:3199";

/// Env overrides are for developers: a release build only lets BLOXREEL_API point at the local test kit.
pub fn base_url(env: Option<String>, built: Option<String>, debug: bool) -> String {
    env.filter(|e| debug || e.trim_end_matches('/') == TEST_BASE).or(built)
        .unwrap_or_else(|| "http://localhost:3100".into()).trim_end_matches('/').to_string()
}

pub fn env_allowed() -> bool {
    cfg!(debug_assertions) || std::env::var("BLOXREEL_API").is_ok_and(|v| v.trim_end_matches('/') == TEST_BASE)
}

pub struct ApiState {
    pub client: reqwest::Client,
    pub base: String,
    pub install_id: String,
    pub test_mode: bool,
    /// Test mode keeps its throwaway token here: an unsigned build asking for the Mac keychain shows scary prompts.
    test_token: std::sync::Mutex<Option<String>>,
}

impl ApiState {
    pub fn new(base: String, install_id: String) -> Self {
        let test_mode = base == TEST_BASE;
        let mut b = reqwest::Client::builder().timeout(std::time::Duration::from_secs(60));
        if test_mode {
            b = b.no_proxy();
        }
        Self { client: b.build().expect("http client"), base, install_id, test_mode, test_token: Default::default() }
    }
    fn token(&self) -> Option<String> {
        if self.test_mode { return self.test_token.lock().unwrap().clone(); }
        entry().ok()?.get_password().ok()
    }
    fn save_token(&self, t: &str) -> Result<(), String> {
        if self.test_mode {
            *self.test_token.lock().unwrap() = Some(t.into());
            return Ok(());
        }
        entry()?.set_password(t).map_err(|e| e.to_string())
    }
    fn forget_token(&self) -> Result<(), String> {
        if self.test_mode {
            *self.test_token.lock().unwrap() = None;
            return Ok(());
        }
        match entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, "device-token").map_err(|e| e.to_string())
}

/// The only server routes the app may call (docs/desktop-api.md). Exact match, all POST.
const ROUTES: &[&str] = &[
    "/api/device/start", "/api/device/poll", "/api/device/sign-out", "/api/me", "/api/videos/reserve", "/api/videos/refund", "/api/videos/recipe", "/api/videos/revise",
    "/api/agent/step", "/api/games/scan", "/api/uploads/start", "/api/uploads/complete", "/api/uploads/abort", "/api/videos/status",
];

/// Every call to our server. The token never leaves Rust.
pub async fn request(st: &ApiState, path: &str, body: Option<Value>, auth: bool) -> Result<Value, String> {
    if !ROUTES.contains(&path) {
        return Err("path not allowed".into());
    }
    let mut rb = st.client.post(format!("{}{}", st.base, path)).json(&body.unwrap_or_else(|| json!({})));
    rb = rb.header("X-Install-Id", &st.install_id);
    if path == "/api/videos/recipe" || path == "/api/games/scan" {
        rb = rb.timeout(std::time::Duration::from_secs(900)); // the AI reads the game, or writes and checks the story; the test kit also fetches the voice once
    }
    if auth {
        rb = rb.bearer_auth(st.token().ok_or("signed_out")?);
    }
    let res = rb.send().await.map_err(|e| {
        crate::media::log(&format!("{path}: {e}"));
        format!("network: {e}")
    })?;
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    if status.as_u16() == 401 && auth {
        let _ = st.forget_token();
        return Err("signed_out".into());
    }
    if !status.is_success() {
        crate::media::log(&format!("{path}: http {} {}", status.as_u16(), text.chars().take(300).collect::<String>()));
        return Err(format!("http {}: {}", status.as_u16(), text.chars().take(300).collect::<String>()));
    }
    Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
}

#[tauri::command]
pub fn config(st: State<'_, ApiState>) -> Value {
    json!({ "apiBase": st.base, "hasToken": st.token().is_some(), "testMode": st.test_mode })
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
        // Test mode approves itself, so a browser tab would only cover the app.
        if !st.test_mode && u.starts_with(&format!("{}/", st.base)) {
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
        st.save_token(t)?;
    }
    Ok(status)
}

/// Ends the token on the server too. Without internet the PC still forgets it.
#[tauri::command]
pub async fn sign_out(st: State<'_, ApiState>) -> Result<(), String> {
    let _ = tokio::time::timeout(std::time::Duration::from_secs(5), request(&st, "/api/device/sign-out", None, true)).await;
    st.forget_token()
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn release_takes_no_env_but_the_test_kit() {
        let env = |e: &str, debug| base_url(Some(e.into()), Some("https://ours.example/".into()), debug);
        assert_eq!(env("https://evil.example", false), "https://ours.example");
        assert_eq!(env("http://127.0.0.1:3198", false), "https://ours.example");
        assert_eq!(env(TEST_BASE, false), TEST_BASE);
        assert_eq!(env("http://dev.example/", true), "http://dev.example");
    }
}
