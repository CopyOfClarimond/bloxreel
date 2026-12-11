//! Studio MCP client over stdio + the allowlist. The allowlist lives HERE, not in the UI:
//! the webview can ask for anything, Rust refuses what is not on the list.
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::process::Stdio;
use tauri::{AppHandle, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::Mutex;
use tokio::time::{timeout, Duration};

include!(concat!(env!("OUT_DIR"), "/hashes.rs"));

/// Read game tree, play/stop, character moves, capture. Never save/publish/edit/insert.
/// Names checked against Studio's tool list. No camera tool exists; the Director's lookAround is the only camera move.
const ALLOWED_TOOLS: &[&str] = &[
    "list_roblox_studios", "get_studio_state", "search_game_tree", "inspect_instance", "get_console_output",
    "start_stop_play", "character_navigation", "screen_capture", "video_capture", "execute_luau",
];
// Every Studio tool takes studio_id (from list_roblox_studios). start_stop_play {is_start}, video_capture {is_start, datamodel_type:"Client"}.

struct Templates {
    director: String,
    next: String,
}

pub struct Mcp {
    _child: Child,
    stdin: ChildStdin,
    out: BufReader<ChildStdout>,
    id: u64,
}

pub struct McpState {
    conn: Mutex<Option<Mcp>>,
    templates: Result<Templates, String>,
}

fn e2s<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}
fn norm(s: &str) -> String {
    s.replace("\r\n", "\n")
}
fn sha(s: &str) -> String {
    format!("{:x}", Sha256::digest(s.as_bytes()))
}

/// Loads the shipped templates and checks them against the hashes baked in at build time.
pub fn load_templates(app: &AppHandle) -> McpState {
    let load = || -> Result<Templates, String> {
        let dir = app.path().resource_dir().map_err(e2s)?.join("director");
        let read = |name: &str, want: &str| {
            let s = norm(&std::fs::read_to_string(dir.join(name)).map_err(e2s)?);
            if sha(&s) == want { Ok(s) } else { Err(format!("{name} does not match its build-time hash")) }
        };
        Ok(Templates { director: read("director.luau", DIRECTOR_SHA256)?, next: read("next.luau", NEXT_SHA256)? })
    };
    McpState { conn: Mutex::new(None), templates: load() }
}

/// Mirror of isAllowedLuau in packages/director: identical line count, one marker line replaced by
/// `VAR = {…}` made only of tokens the TS writer can emit, every other line byte-identical.
fn template_ok(source: &str, template: &str, marker: &str, var: &str) -> bool {
    let src = norm(source);
    let sl: Vec<&str> = src.split('\n').collect();
    let tl: Vec<&str> = template.split('\n').collect();
    let m = format!("--[[{marker}]]");
    let Some(i) = tl.iter().position(|l| *l == m) else { return false };
    if sl.len() != tl.len() {
        return false;
    }
    let re = Regex::new(&format!(
        r#"^{var} = \{{(?:"(?:[A-Za-z0-9 _.\-]|\\\d{{3}})*"|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|[a-z][A-Za-z0-9]*=|true|false|[{{}},]|\s)*\}}$"#
    ))
    .unwrap();
    re.is_match(sl[i]) && sl.iter().zip(&tl).enumerate().all(|(j, (a, b))| j == i || a == b)
}

fn luau_allowed(t: &Templates, source: &str) -> bool {
    template_ok(source, &t.director, "CONFIG", "CONFIG") || template_ok(source, &t.next, "ACTION", "ACTION")
}

fn studio_running() -> bool {
    use sysinfo::{ProcessesToUpdate, System};
    let mut sys = System::new();
    sys.refresh_processes(ProcessesToUpdate::All, true);
    sys.processes().values().any(|p| p.name().to_string_lossy().to_lowercase().starts_with("robloxstudio"))
}

// verify: where Studio's MCP server binary lives and how it is started (path, `--stdio` flag). Env var overrides.
fn mcp_binary() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("BLOXREEL_STUDIO_MCP") {
        return Some(p.into());
    }
    if cfg!(target_os = "windows") {
        let versions = PathBuf::from(std::env::var("LOCALAPPDATA").ok()?).join("Roblox").join("Versions");
        std::fs::read_dir(versions).ok()?.flatten().map(|e| e.path().join("StudioMCP.exe")).filter(|p| p.exists())
            .max_by_key(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok())
    } else {
        let p = PathBuf::from("/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP");
        p.exists().then_some(p)
    }
}

impl Mcp {
    async fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.id += 1;
        let id = self.id;
        let mut s = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }).to_string();
        s.push('\n');
        self.stdin.write_all(s.as_bytes()).await.map_err(e2s)?;
        self.stdin.flush().await.map_err(e2s)?;
        timeout(Duration::from_secs(120), async {
            loop {
                let mut line = String::new();
                if self.out.read_line(&mut line).await.map_err(e2s)? == 0 {
                    return Err("studio mcp closed".to_string());
                }
                let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
                if v.get("id") == Some(&json!(id)) {
                    if let Some(e) = v.get("error") {
                        return Err(e.to_string());
                    }
                    return Ok(v["result"].clone());
                }
            }
        })
        .await
        .map_err(|_| "studio mcp timeout".to_string())?
    }
}

async fn connect() -> Result<Mcp, String> {
    let bin = mcp_binary().ok_or("Studio MCP binary not found (set BLOXREEL_STUDIO_MCP)")?;
    let mut child = Command::new(bin).arg("--stdio").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .kill_on_drop(true).spawn().map_err(e2s)?;
    let stdin = child.stdin.take().ok_or("no stdin")?;
    let out = BufReader::new(child.stdout.take().ok_or("no stdout")?);
    let mut m = Mcp { _child: child, stdin, out, id: 0 };
    m.request("initialize", json!({
        "protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": { "name": "bloxreel-desktop", "version": env!("CARGO_PKG_VERSION") }
    })).await?;
    m.stdin.write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n").await.map_err(e2s)?;
    Ok(m)
}

#[tauri::command]
pub async fn studio_status(st: State<'_, McpState>) -> Result<Value, String> {
    let connected = st.conn.lock().await.is_some();
    Ok(json!({ "running": studio_running(), "connected": connected, "mcpFound": mcp_binary().is_some(), "directorOk": st.templates.is_ok() }))
}

#[tauri::command]
pub async fn mcp_connect(st: State<'_, McpState>) -> Result<(), String> {
    if !studio_running() {
        return Err("Roblox Studio is not running".into());
    }
    let mut g = st.conn.lock().await;
    if g.is_none() {
        *g = Some(connect().await?);
    }
    Ok(())
}

/// The one place a tool call is checked and sent. Everything (webview command, Director helper) goes through here.
async fn call_inner(st: &McpState, tool: &str, args: Value) -> Result<Value, String> {
    if !ALLOWED_TOOLS.contains(&tool) {
        return Err(format!("tool not allowed: {tool}"));
    }
    if tool == "execute_luau" {
        let t = st.templates.as_ref().map_err(|e| format!("director unavailable: {e}"))?;
        // Exactly {code, datamodel_type, studio_id}; the Director only ever runs on the Server datamodel, never Edit.
        let o = args.as_object().filter(|o| o.len() == 3);
        let code = o.and_then(|o| o.get("code")).and_then(Value::as_str);
        let dm = o.and_then(|o| o.get("datamodel_type")).and_then(Value::as_str);
        let id = o.and_then(|o| o.get("studio_id")).and_then(Value::as_str);
        if dm != Some("Server") || id.is_none() || !code.is_some_and(|c| luau_allowed(t, c)) {
            return Err("execute_luau refused: not exact Director output on the Server datamodel".into());
        }
    }
    let mut g = st.conn.lock().await;
    let m = g.as_mut().ok_or("not connected to Studio")?;
    let r = m.request("tools/call", json!({ "name": tool, "arguments": args })).await;
    if matches!(&r, Err(e) if e.contains("closed") || e.contains("timeout")) {
        *g = None;
    }
    r
}

#[tauri::command]
pub async fn mcp_call(st: State<'_, McpState>, tool: String, args: Value) -> Result<Value, String> {
    call_inner(&st, &tool, args).await
}

// ---- Director: Rust builds the Luau from the shipped templates (port of buildDirectorScript / buildNextScript) ----
const ACTION_KINDS: &[&str] = &["goTo", "interact", "wait", "lookAround", "jump", "idle"];

fn lua_str(s: &str) -> String {
    let body: String = s.chars().map(|c| if c.is_ascii_alphanumeric() || " _.-".contains(c) { c.to_string() } else { format!("\\{:03}", c as u32) }).collect();
    format!("\"{body}\"")
}
fn inject(template: &str, marker: &str, line: String) -> String {
    let m = format!("--[[{marker}]]");
    template.split('\n').map(|l| if l == m { line.as_str() } else { l }).collect::<Vec<_>>().join("\n")
}

#[tauri::command]
pub async fn director_run(st: State<'_, McpState>, studio_id: String, kind: String, params: Value) -> Result<Value, String> {
    let t = st.templates.as_ref().map_err(|e| format!("director unavailable: {e}"))?;
    let num = |k: &str| params.get(k).and_then(Value::as_f64).filter(|n| n.is_finite());
    let code = match kind.as_str() {
        "start" => {
            let secs = num("maxSeconds").unwrap_or(60.0).round().clamp(10.0, 180.0) as u32;
            let seed = num("seed").unwrap_or(1.0).round().clamp(0.0, 2147483647.0) as u32;
            let allowed = ACTION_KINDS.iter().map(|k| lua_str(k)).collect::<Vec<_>>().join(",");
            let rarity = ["rare", "epic", "legendary", "mythic", "secret"].iter().map(|k| lua_str(k)).collect::<Vec<_>>().join(",");
            inject(&t.director, "CONFIG", format!("CONFIG = {{goal={},maxSeconds={secs},allowed={{{allowed}}},seed={seed},rarityWords={{{rarity}}}}}", lua_str("explore")))
        }
        "next" => {
            let k = params.get("kind").and_then(Value::as_str).ok_or("kind missing")?;
            if k != "stop" && !ACTION_KINDS.contains(&k) {
                return Err("bad action kind".into());
            }
            let seq = num("seq").filter(|n| (1.0..=1e6).contains(n)).ok_or("bad seq")?.round() as u32;
            let mut f = format!("seq={seq},kind={}", lua_str(k));
            if let Some(n) = num("target") {
                if !(1.0..=1000.0).contains(&n) { return Err("bad target".into()); }
                f += &format!(",target={}", n.round() as u32);
            }
            if let Some(n) = num("secs") {
                if !(0.0..=10.0).contains(&n) { return Err("bad secs".into()); }
                f += &format!(",secs={n}");
            }
            inject(&t.next, "ACTION", format!("ACTION = {{{f}}}"))
        }
        _ => return Err("bad director command".into()),
    };
    call_inner(&st, "execute_luau", json!({ "code": code, "datamodel_type": "Server", "studio_id": studio_id })).await
}

#[cfg(test)]
mod tests {
    use super::*;
    const T: &str = "local CONFIG = {}\n--[[CONFIG]]\nprint(1)";
    #[test]
    fn accepts_builder_output_only() {
        assert!(template_ok("local CONFIG = {}\nCONFIG = {goal=\"a b\",n=1,x={1,2}}\nprint(1)", T, "CONFIG", "CONFIG"));
        assert!(!template_ok("local CONFIG = {}\nCONFIG = {}\nprint(1)\nos.exit()", T, "CONFIG", "CONFIG"));
        assert!(!template_ok("local CONFIG = {}\nCONFIG = {a=f()}\nprint(1)", T, "CONFIG", "CONFIG"));
        assert!(!template_ok("local CONFIG = {}\nCONFIG = {}\nprint(2)", T, "CONFIG", "CONFIG"));
    }
}
