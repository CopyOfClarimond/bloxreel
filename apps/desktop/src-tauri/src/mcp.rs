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

/// Errors the app shows as they are: plain sentences.
const GONE: &str = "Roblox Studio stopped answering. Restart Studio and try again.";
const NO_MCP: &str = "Studio MCP is off. In Studio, open Assistant, then the ... menu, then Manage MCP Servers, and turn on Studio MCP.";

/// Read game tree, play/stop, character moves, capture. Never save/publish/edit/insert.
/// Names checked against Studio's tool list. No camera tool exists; the Director's lookAround is the only camera move.
const ALLOWED_TOOLS: &[&str] = &[
    "list_roblox_studios", "get_studio_state", "search_game_tree", "inspect_instance", "get_console_output",
    "start_stop_play", "character_navigation", "screen_capture", "video_capture", "execute_luau",
    // Reading the game's code to find its best moments (apps/desktop/src/highlights.ts). Read-only tools.
    "script_search", "script_grep", "script_read",
];
// Every Studio tool takes studio_id (from list_roblox_studios). start_stop_play {is_start}, video_capture {is_start, datamodel_type:"Client"}.

struct Templates {
    director: String,
    next: String,
    trigger: String,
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
        Ok(Templates { director: read("director.luau", DIRECTOR_SHA256)?, next: read("next.luau", NEXT_SHA256)?, trigger: read("trigger.luau", TRIGGER_SHA256)? })
    };
    McpState { conn: Mutex::new(None), templates: load() }
}

/// Identical line count, one marker line replaced by `VAR = {…}` made only of tokens lua_str / lua_value
/// can emit, every other line byte-identical.
fn template_ok(source: &str, template: &str, marker: &str, var: &str) -> bool {
    let src = norm(source);
    let sl: Vec<&str> = src.split('\n').collect();
    let tl: Vec<&str> = template.split('\n').collect();
    let m = format!("--[[{marker}]]");
    let Some(i) = tl.iter().position(|l| *l == m) else { return false };
    if sl.len() != tl.len() {
        return false;
    }
    if !sl.iter().zip(&tl).enumerate().all(|(j, (a, b))| j == i || a == b) {
        return false;
    }
    let re = Regex::new(&format!(
        r#"^{var} = \{{(?:"(?:[A-Za-z0-9 _.\-]|\\\d{{3}})*"|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|[a-z][A-Za-z0-9]*=|true|false|[{{}},]|\s)*\}}$"#
    ))
    .unwrap();
    re.is_match(sl[i])
}

fn luau_allowed(t: &Templates, source: &str) -> bool {
    template_ok(source, &t.director, "CONFIG", "CONFIG") || template_ok(source, &t.next, "ACTION", "ACTION")
}

/// Exactly {code, datamodel_type, studio_id}; the Director only ever runs on the Client datamodel, never Edit.
fn exec_ok(t: &Templates, args: &Value) -> bool {
    let o = args.as_object().filter(|o| o.len() == 3);
    let text = |k: &str| o.and_then(|o| o.get(k)).and_then(Value::as_str);
    let code = text("code");
    let step = code.is_some_and(|c| template_ok(c, &t.trigger, "STEP", "STEP"));
    // On the Server of the play session: the server steps, and teleport (streaming maps). One kind= only: the last one wins in Luau.
    let server = code.and_then(|c| c.lines().find(|l| l.starts_with("STEP = {"))).is_some_and(|l| {
        l.matches("kind=").count() == 1 && ["fire_client", "fire_bindable", "set_attribute", "teleport"].iter().any(|k| l.starts_with(&format!("STEP = {{kind=\"{k}\"")))
    });
    text("studio_id").is_some() && match text("datamodel_type") {
        Some("Client") => step || code.is_some_and(|c| luau_allowed(t, c)),
        Some("Server") => step && server,
        _ => false,
    }
}

pub fn studio_running() -> bool {
    use sysinfo::{ProcessesToUpdate, System};
    let mut sys = System::new();
    sys.refresh_processes(ProcessesToUpdate::All, true);
    sys.processes().values().any(|p| p.name().to_string_lossy().to_lowercase().starts_with("robloxstudio"))
}

// verify: where Studio's MCP server binary lives and how it is started (path, `--stdio` flag). Env var overrides.
fn mcp_binary() -> Option<PathBuf> {
    if let Some(p) = std::env::var("BLOXREEL_STUDIO_MCP").ok().filter(|_| crate::api::env_allowed()) {
        return Some(p.into());
    }
    if cfg!(target_os = "windows") {
        let env = |k: &str| std::env::var(k).ok().map(PathBuf::from);
        let local = env("LOCALAPPDATA");
        let roots = [(&local, "Roblox"), (&env("ProgramFiles(x86)"), "Roblox"), (&local, "Bloxstrap"), (&local, "Fishstrap")];
        pick_mcp(roots.into_iter().filter_map(|(base, name)| Some(base.as_ref()?.join(name).join("Versions"))))
    } else {
        let rel = "RobloxStudio.app/Contents/MacOS/StudioMCP";
        let home = std::env::var("HOME").ok().map(|h| PathBuf::from(h).join("Applications").join(rel));
        [Some(PathBuf::from("/Applications").join(rel)), home].into_iter().flatten().find(|p| p.exists())
    }
}

/// The newest StudioMCP.exe in any of these Versions folders.
fn pick_mcp(versions: impl Iterator<Item = PathBuf>) -> Option<PathBuf> {
    let all: Vec<PathBuf> = versions.flat_map(|v| std::fs::read_dir(v).into_iter().flatten().flatten().map(|e| e.path())).collect();
    // Old version folders keep a stale StudioMCP.exe: prefer folders that also hold Studio itself.
    let live: Vec<&PathBuf> = all.iter().filter(|d| d.join("RobloxStudioBeta.exe").exists()).collect();
    let pick = |dirs: Vec<&PathBuf>| dirs.into_iter().map(|d| d.join("StudioMCP.exe")).filter(|p| p.exists())
        .max_by_key(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok());
    pick(live).or_else(|| pick(all.iter().collect()))
}

impl Mcp {
    async fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        self.id += 1;
        let id = self.id;
        let mut s = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }).to_string();
        s.push('\n');
        // A failed write means the helper is gone: GONE makes `send` drop it and the next batch reconnects.
        self.stdin.write_all(s.as_bytes()).await.map_err(|_| GONE.to_string())?;
        self.stdin.flush().await.map_err(|_| GONE.to_string())?;
        timeout(Duration::from_secs(120), async {
            loop {
                let mut line = String::new();
                if self.out.read_line(&mut line).await.map_err(e2s)? == 0 {
                    return Err(GONE.to_string());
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
        .map_err(|_| GONE.to_string())?
    }
}

async fn connect() -> Result<Mcp, String> {
    let bin = mcp_binary().ok_or(NO_MCP)?;
    let mut cmd = Command::new(bin);
    cmd.arg("--stdio").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // no black console window
    let mut child = cmd.spawn().map_err(e2s)?;
    let stdin = child.stdin.take().ok_or("no stdin")?;
    let out = BufReader::new(child.stdout.take().ok_or("no stdout")?);
    let mut m = Mcp { _child: child, stdin, out, id: 0 };
    m.request("initialize", json!({
        "protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": { "name": "bloxreel-desktop", "version": env!("CARGO_PKG_VERSION") }
    })).await?;
    m.stdin.write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n").await.map_err(|_| GONE.to_string())?;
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
        return Err("Open your game in Roblox Studio first.".into());
    }
    let mut g = st.conn.lock().await;
    if g.is_none() {
        *g = Some(connect().await.inspect_err(|e| crate::media::log(&format!("studio connect: {e}")))?);
    }
    Ok(())
}

/// The one place a tool call is checked. Everything (webview command, Director helper) goes through here.
async fn call_inner(st: &McpState, tool: &str, args: Value) -> Result<Value, String> {
    if !ALLOWED_TOOLS.contains(&tool) {
        return Err(format!("tool not allowed: {tool}"));
    }
    if tool == "execute_luau" {
        let t = st.templates.as_ref().map_err(|e| format!("director unavailable: {e}"))?;
        if !exec_ok(t, &args) {
            return Err("execute_luau refused: not exact template output in the play session".into());
        }
    }
    send(st, tool, args).await
}

/// Raw send, no allowlist. Only call_inner and the fixed-shape studio_press may use it.
async fn send(st: &McpState, tool: &str, args: Value) -> Result<Value, String> {
    let mut g = st.conn.lock().await;
    let m = g.as_mut().ok_or("not connected to Studio")?;
    let r = m.request("tools/call", json!({ "name": tool, "arguments": args })).await;
    if matches!(&r, Err(e) if e == GONE) {
        *g = None;
    }
    r.and_then(tool_ok).inspect_err(|e| crate::media::log(&format!("studio {tool}: {e}")))
}

/// A tool result with isError:true is a failure, not a success (e.g. "NoSpaceOnDevice").
fn tool_ok(v: Value) -> Result<Value, String> {
    if v.get("isError").and_then(Value::as_bool) == Some(true) {
        let text = v["content"].as_array().into_iter().flatten().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n");
        return Err(text.chars().take(300).collect());
    }
    Ok(v)
}

/// Clicks a Studio-window position (e.g. a game button the Director reported). Fixed shape, not reachable via mcp_call.
#[tauri::command]
pub async fn studio_press(st: State<'_, McpState>, studio_id: String, x: f64, y: f64) -> Result<(), String> {
    if ![x, y].iter().all(|n| n.is_finite() && (0.0..=10000.0).contains(n)) {
        return Err("bad press position".into());
    }
    let (x, y) = (x.round() as i64, y.round() as i64);
    let args = json!({
        "datamodel_type": "Client", "studio_id": studio_id,
        "actions": [{ "action": "moveTo", "x": x, "y": y }, { "action": "mouseButtonClick", "mouse_button": "left" }]
    });
    send(&st, "user_mouse_input", args).await.map(|_| ())
}

#[tauri::command]
pub async fn mcp_call(st: State<'_, McpState>, tool: String, args: Value) -> Result<Value, String> {
    call_inner(&st, &tool, args).await
}

// ---- Director: Rust builds the Luau from the shipped templates ----
const ACTION_KINDS: &[&str] = &["goTo", "interact", "press", "tool", "camera", "wait", "lookAround", "jump", "idle"];
const STYLES: &[&str] = &["follow", "orbit", "closeup", "wide"];

fn lua_str(s: &str) -> String {
    let body: String = s.chars().map(|c| if c.is_ascii_alphanumeric() || " _.-".contains(c) { c.to_string() } else { format!("\\{:03}", c as u32) }).collect();
    format!("\"{body}\"")
}
fn inject(template: &str, marker: &str, line: String) -> String {
    let m = format!("--[[{marker}]]");
    template.split('\n').map(|l| if l == m { line.as_str() } else { l }).collect::<Vec<_>>().join("\n")
}

fn director_code(t: &Templates, kind: &str, params: &Value) -> Result<String, String> {
    let num = |k: &str| params.get(k).and_then(Value::as_f64).filter(|n| n.is_finite());
    Ok(match kind {
        "start" => {
            let secs = num("maxSeconds").unwrap_or(60.0).round().clamp(10.0, 900.0) as u32;
            let seed = num("seed").unwrap_or(1.0).round().clamp(0.0, 2147483647.0) as u32;
            let run = num("run").filter(|n| (1.0..=2147483647.0).contains(n)).ok_or("bad run")?.round() as u32;
            let allowed = ACTION_KINDS.iter().map(|k| lua_str(k)).collect::<Vec<_>>().join(",");
            let rarity = ["rare", "epic", "legendary", "mythic", "secret"].iter().map(|k| lua_str(k)).collect::<Vec<_>>().join(",");
            inject(&t.director, "CONFIG", format!("CONFIG = {{goal={},maxSeconds={secs},allowed={{{allowed}}},seed={seed},run={run},rarityWords={{{rarity}}}}}", lua_str("explore")))
        }
        "next" => {
            let k = params.get("kind").and_then(Value::as_str).ok_or("kind missing")?;
            if !["stop", "pressed"].contains(&k) && !ACTION_KINDS.contains(&k) {
                return Err("bad action kind".into());
            }
            let seq = num("seq").filter(|n| (1.0..=1e6).contains(n)).ok_or("bad seq")?.round() as u32;
            let mut f = format!("seq={seq},kind={}", lua_str(k));
            if let Some(n) = num("target") {
                if !(1.0..=1e6).contains(&n) { return Err("bad target".into()); }
                f += &format!(",target={}", n.round() as u32);
            }
            if let Some(s) = params.get("style") {
                let s = s.as_str().filter(|s| STYLES.contains(s)).ok_or("bad style")?;
                f += &format!(",style={}", lua_str(s));
            }
            if let Some(n) = num("secs") {
                if !(0.0..=10.0).contains(&n) { return Err("bad secs".into()); }
                f += &format!(",secs={n}");
            }
            inject(&t.next, "ACTION", format!("ACTION = {{{f}}}"))
        }
        _ => return Err("bad director command".into()),
    })
}

#[tauri::command]
pub async fn director_run(st: State<'_, McpState>, studio_id: String, kind: String, params: Value) -> Result<Value, String> {
    let t = st.templates.as_ref().map_err(|e| format!("director unavailable: {e}"))?;
    let code = director_code(t, &kind, &params)?;
    call_inner(&st, "execute_luau", json!({ "code": code, "datamodel_type": "Client", "studio_id": studio_id })).await
}

// ---- Highlight steps: data in, one audited template out ----

/// Money, saving, moderation, leaving the place. Same lists and rule as DENY in packages/shared/src/highlights.ts and trigger.luau; tests compare them.
const DENY_PARTS: &[&str] = &[
    "purchase", "robux", "product", "gamepass", "game pass", "datastore", "data store", "profilestore",
    "profile store", "publish", "webhook", "marketplace", "teleportservice", "teleport service", "teleporttoplace",
    "teleport to place", "reserveserver", "reserve server", "httpservice", "messaging", "admin", "moderat", "report",
    "delete", "wipe", "resetdata", "reset data", "gift", "trade", "donat", "premium", "subscription", "invite",
];
/// Only as a whole word: "AdminBan" and "ban_user" are refused, Banana and Urban are fine.
const DENY_WORDS: &[&str] = &[
    "ban", "bans", "banned", "banning", "banuser", "banusers", "banplayer", "banplayers", "banlist", "banhammer",
    "unban", "unbanned", "kick", "kicks", "kicked", "kicking", "kickuser", "kickplayer", "kickplayers", "kickall",
    "votekick", "save", "saves", "saved", "saving", "savedata", "savefile", "savegame", "saveplayer", "saveslot",
    "saveall", "autosave",
];
fn denied(s: &str) -> bool {
    let sub = |re: &str, s: &str, to: &str| Regex::new(re).unwrap().replace_all(s, to).into_owned();
    let words = sub("([A-Z])([A-Z][a-z])", &sub("([a-z])([A-Z])", s, "$1 $2"), "$1 $2");
    let words = format!(" {} ", sub("[^A-Za-z]+", &words, " ").to_lowercase());
    let low = s.to_lowercase();
    // Test runs only: names one game's owner told us not to touch, comma separated.
    #[cfg(debug_assertions)]
    if std::env::var("BLOXREEL_DENY").is_ok_and(|l| l.to_lowercase().split(',').any(|w| !w.is_empty() && low.contains(w))) { return true; }
    DENY_PARTS.iter().any(|w| low.contains(w)) || DENY_WORDS.iter().any(|w| words.contains(&format!(" {w} ")))
}
fn path_ok(p: &str) -> bool {
    p.len() <= 200 && Regex::new(r"^[A-Za-z0-9_ ]+(\.[A-Za-z0-9_ ]+)*$").unwrap().is_match(p) && !denied(p)
}
/// A path, or "~Name" (the nearest thing of that name). Only for teleport, look and prompt.
fn place_ok(p: &str) -> bool {
    match p.strip_prefix('~') {
        Some(n) => Regex::new(r"^[A-Za-z0-9_ ]{1,60}$").unwrap().is_match(n) && !denied(n),
        None => path_ok(p),
    }
}
fn lua_num(v: &Value) -> Result<String, String> {
    match v.as_f64() {
        Some(n) if n.is_finite() => Ok(n.to_string()),
        _ => Err("bad number".into()),
    }
}
/// JSON value -> Luau data made only of the tokens template_ok accepts. budget counts values, so a huge tree is refused.
fn lua_value(v: &Value, depth: usize, budget: &mut usize) -> Result<String, String> {
    if depth > 10 || *budget == 0 {
        return Err("value too big".into());
    }
    *budget -= 1;
    Ok(match v {
        Value::Null => "{t=\"nil\"}".into(),
        Value::Bool(b) => b.to_string(),
        Value::Number(_) => lua_num(v)?,
        Value::String(s) if s.len() <= 300 => lua_str(s),
        Value::String(_) => return Err("string too long".into()),
        Value::Array(a) => {
            let e = a.iter().map(|x| lua_value(x, depth + 1, budget)).collect::<Result<Vec<_>, _>>()?;
            format!("{{t=\"list\",e={{{}}}}}", e.join(","))
        }
        Value::Object(o) => {
            let num = |k: &str| o.get(k).ok_or_else(|| format!("missing {k}")).and_then(lua_num);
            match o.get("$").and_then(Value::as_str) {
                Some("vector3") => format!("{{t=\"vector3\",x={},y={},z={}}}", num("x")?, num("y")?, num("z")?),
                Some("color3") => format!("{{t=\"color3\",r={},g={},b={}}}", num("r")?, num("g")?, num("b")?),
                Some("cframe") => {
                    let c = o.get("c").and_then(Value::as_array).filter(|c| c.len() == 12).ok_or("bad cframe")?;
                    format!("{{t=\"cframe\",c={{{}}}}}", c.iter().map(lua_num).collect::<Result<Vec<_>, _>>()?.join(","))
                }
                Some("instance") => {
                    let p = o.get("path").and_then(Value::as_str).filter(|p| path_ok(p)).ok_or("bad path")?;
                    format!("{{t=\"instance\",path={}}}", lua_str(p))
                }
                Some(k @ ("player" | "character" | "root")) => format!("{{t=\"{k}\"}}"),
                Some("userId") => "{t=\"userid\"}".into(),
                Some("serverNow") => format!("{{t=\"servernow\",plus={}}}", if o.contains_key("plus") { num("plus")? } else { "0".into() }),
                Some(_) => return Err("unknown value type".into()),
                None => {
                    let mut e = Vec::new();
                    for (k, x) in o {
                        if k.len() > 60 { return Err("key too long".into()); }
                        e.push(format!("{{{},{}}}", lua_str(k), lua_value(x, depth + 1, budget)?));
                    }
                    format!("{{t=\"map\",e={{{}}}}}", e.join(","))
                }
            }
        }
    })
}
fn any_denied(v: &Value) -> bool {
    match v {
        Value::String(s) => denied(s),
        Value::Array(a) => a.iter().any(any_denied),
        Value::Object(o) => o.iter().any(|(k, x)| denied(k) || any_denied(x)),
        _ => false,
    }
}
/// One step -> (datamodel, STEP line). Refuses anything that is not on the list.
fn step_line(step: &Value) -> Result<(&'static str, String), String> {
    if step.to_string().len() > 24 * 1024 {
        return Err("step too big".into());
    }
    let text = |k: &str, max: usize| step.get(k).and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() <= max).map(str::to_string).ok_or_else(|| format!("bad {k}"));
    let path = |k: &str| text(k, 200).and_then(|p| if path_ok(&p) { Ok(p) } else { Err("path refused".into()) });
    let place = |k: &str| text(k, 200).and_then(|p| if place_ok(&p) { Ok(p) } else { Err("path refused".into()) });
    let secs = |max: f64| step.get("seconds").and_then(Value::as_f64).filter(|n| (0.0..=max).contains(n)).ok_or_else(|| "bad seconds".to_string());
    let id = || text("id", 24).and_then(|s| if s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') { Ok(s) } else { Err("bad id".into()) });
    let args = || -> Result<String, String> {
        let a = step.get("args").and_then(Value::as_array).filter(|a| a.len() <= 6).ok_or("bad args")?;
        let mut budget = 3000;
        Ok(a.iter().map(|v| lua_value(v, 0, &mut budget)).collect::<Result<Vec<_>, _>>()?.join(","))
    };
    let kind = step.get("do").and_then(Value::as_str).ok_or("bad step")?;
    Ok(match kind {
        "hold" => ("Client", format!("kind=\"hold\",secs={}", secs(60.0)?)),
        "watch" => ("Client", format!("kind=\"watch\",secs={}", secs(60.0)?)),
        "report" => ("Client", "kind=\"report\"".into()),
        "read" => ("Client", format!("kind=\"read\",id={}", lua_str(&id()?))),
        "teleport" => ("Client", format!("kind=\"teleport\",path={}", lua_str(&place("to")?))),
        "press" => {
            let t = text("text", 40)?;
            if denied(&t) { return Err("button refused".into()); }
            ("Client", format!("kind=\"button\",text={}", lua_str(&t)))
        }
        "record" => {
            let take = step.get("take").and_then(Value::as_u64).filter(|n| (1..=4).contains(n)).unwrap_or(1);
            let mut f = format!("kind=\"record\",path={},id={},take={take}", lua_str(&path("remote")?), lua_str(&id()?));
            if let Some(a) = step.get("argIs") {
                let i = a.get("index").and_then(Value::as_u64).filter(|n| (1..=4).contains(n)).ok_or("bad index")?;
                let e = a.get("equals").and_then(Value::as_str).filter(|s| s.len() <= 60).ok_or("bad equals")?;
                f += &format!(",index={i},equals={}", lua_str(e));
            }
            ("Client", f)
        }
        "fire_client" => ("Server", format!("kind=\"fire_client\",path={},args={{{}}}", lua_str(&path("remote")?), args()?)),
        "fire_server" => {
            if step.get("args").is_some_and(any_denied) { return Err("argument refused".into()); }
            ("Client", format!("kind=\"fire_server\",path={},args={{{}}}", lua_str(&path("remote")?), args()?))
        }
        "fire_bindable" => {
            if step.get("args").is_some_and(any_denied) { return Err("argument refused".into()); }
            let dm = match step.get("side").and_then(Value::as_str) { Some("server") => "Server", Some("client") => "Client", _ => return Err("bad side".into()) };
            (dm, format!("kind=\"fire_bindable\",path={},args={{{}}}", lua_str(&path("event")?), args()?))
        }
        "set_attribute" => {
            let name = text("name", 40)?;
            let now = |v: &Value| v.get("$").and_then(Value::as_str) == Some("serverNow");
            let v = step.get("value").filter(|v| v.is_number() || v.is_boolean() || now(v) || v.as_str().is_some_and(|s| s.len() <= 60)).ok_or("bad value")?;
            let on = match step.get("on").and_then(Value::as_str) { None | Some("player") => String::new(), Some(_) => format!("path={},", lua_str(&path("on")?)) };
            if denied(&name) || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') { return Err("attribute refused".into()); }
            ("Server", format!("kind=\"set_attribute\",{on}name={},value={}", lua_str(&name), lua_value(v, 0, &mut 1)?))
        }
        "look" => match step.get("at") {
            Some(Value::String(_)) => ("Client", format!("kind=\"look\",path={}", lua_str(&place("at")?))),
            Some(p @ Value::Object(_)) => {
                let n = |k: &str| p.get(k).ok_or_else(|| format!("missing {k}")).and_then(lua_num);
                ("Client", format!("kind=\"look\",x={},y={},z={}", n("x")?, n("y")?, n("z")?))
            }
            _ => return Err("bad look".into()),
        },
        "prompt" => {
            let mut f = "kind=\"prompt\"".to_string();
            if step.get("at").is_some() { f += &format!(",path={}", lua_str(&place("at")?)); }
            if step.get("text").is_some() {
                let t = text("text", 40)?;
                if denied(&t) { return Err("prompt refused".into()); }
                f += &format!(",text={}", lua_str(&t));
            }
            if step.get("at").is_none() && step.get("text").is_none() { return Err("bad prompt".into()); }
            ("Client", f)
        }
        "equip" => ("Client", format!("kind=\"equip\",text={}", lua_str(&text("tool", 60)?))),
        _ => return Err("step not allowed".into()),
    })
}

fn trigger_code(t: &Templates, step: &Value) -> Result<(&'static str, String), String> {
    let (dm, line) = step_line(step)?;
    Ok((dm, inject(&t.trigger, "STEP", format!("STEP = {{{line}}}"))))
}

/// Runs one highlight step in the play session and returns the template's answer ("ok", "error: ...", "at X Y", a recorded value).
#[tauri::command]
pub async fn trigger_run(st: State<'_, McpState>, studio_id: String, step: Value) -> Result<String, String> {
    let t = st.templates.as_ref().map_err(|e| format!("director unavailable: {e}"))?;
    let (dm, code) = trigger_code(t, &step)?;
    let answer = run_step(&st, &code, dm, &studio_id).await?;
    // Streaming maps: the client does not have a far place yet, the server does.
    if step["do"] == "teleport" && answer.trim() == "error: no such place" {
        let answer = run_step(&st, &code, "Server", &studio_id).await?;
        tokio::time::sleep(Duration::from_secs(1)).await; // the area loads
        return Ok(answer);
    }
    Ok(answer)
}

async fn run_step(st: &McpState, code: &str, dm: &str, studio_id: &str) -> Result<String, String> {
    let r = call_inner(st, "execute_luau", json!({ "code": code, "datamodel_type": dm, "studio_id": studio_id })).await?;
    Ok(r["content"].as_array().into_iter().flatten().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    const T: &str = "local CONFIG = {}\n--[[CONFIG]]\nprint(1)";
    #[test]
    fn mcp_is_found_in_a_second_folder_and_next_to_studio() {
        let root = std::env::temp_dir().join(format!("bloxreel-mcp-{}", std::process::id()));
        for f in ["b/old/StudioMCP.exe", "b/live/StudioMCP.exe", "b/live/RobloxStudioBeta.exe"] {
            std::fs::create_dir_all(root.join(f).parent().unwrap()).unwrap();
            std::fs::write(root.join(f), "x").unwrap();
        }
        assert_eq!(pick_mcp([root.join("none"), root.join("b")].into_iter()), Some(root.join("b").join("live").join("StudioMCP.exe")));
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn is_error_result_fails() {
        assert!(tool_ok(json!({ "content": [{ "text": "ok" }] })).is_ok());
        let e = tool_ok(json!({ "isError": true, "content": [{ "type": "text", "text": "NoSpaceOnDevice" }] })).unwrap_err();
        assert_eq!(e, "NoSpaceOnDevice");
    }
    #[test]
    fn accepts_builder_output_only() {
        assert!(template_ok("local CONFIG = {}\nCONFIG = {goal=\"a b\",n=1,x={1,2}}\nprint(1)", T, "CONFIG", "CONFIG"));
        assert!(!template_ok("local CONFIG = {}\nCONFIG = {}\nprint(1)\nos.exit()", T, "CONFIG", "CONFIG"));
        assert!(!template_ok("local CONFIG = {}\nCONFIG = {a=f()}\nprint(1)", T, "CONFIG", "CONFIG"));
        assert!(!template_ok("local CONFIG = {}\nCONFIG = {}\nprint(2)", T, "CONFIG", "CONFIG"));
    }
    #[test]
    fn highlight_steps_are_data_only() {
        let throw = json!({ "do": "fire_client", "remote": "ReplicatedStorage.Net.Event", "args": ["ActiveThrows", [{ "Id": 9, "Rarest": true, "At": { "$": "serverNow", "plus": 0.3 }, "Dir": { "$": "vector3", "x": 0, "y": 0, "z": 1.5 } }]] });
        let (dm, line) = step_line(&throw).unwrap();
        assert_eq!(dm, "Server");
        assert!(line.contains("{t=\"vector3\",x=0,y=0,z=1.5}"));
        let tpl = "local STEP = {}\n--[[STEP]]\nprint(1)";
        assert!(template_ok(&inject(tpl, "STEP", format!("STEP = {{{line}}}")), tpl, "STEP", "STEP"));
        let evil = json!({ "do": "fire_client", "remote": "ReplicatedStorage.E", "args": ["\"}) os.exit() --[["] });
        let (_, l) = step_line(&evil).unwrap();
        assert!(template_ok(&inject(tpl, "STEP", format!("STEP = {{{l}}}")), tpl, "STEP", "STEP") && !l.contains("os.exit()"));
        let at = json!({ "do": "set_attribute", "on": "Workspace", "name": "EventEndsAt", "value": { "$": "serverNow", "plus": 60 } });
        assert_eq!(step_line(&at).unwrap(), ("Server", "kind=\"set_attribute\",path=\"Workspace\",name=\"EventEndsAt\",value={t=\"servernow\",plus=60}".to_string()));
        for bad in [
            json!({ "do": "run", "code": "x" }),
            json!({ "do": "fire_server", "remote": "ReplicatedStorage.Net.Request", "args": ["PurchaseItem"] }),
            json!({ "do": "fire_client", "remote": "ReplicatedStorage.PurchaseRobux", "args": [] }),
            json!({ "do": "fire_client", "remote": "ReplicatedStorage.E:Destroy()", "args": [] }),
            json!({ "do": "teleport", "to": "ServerStorage.DataStore" }),
            json!({ "do": "fire_client", "remote": "A.B", "args": [{ "$": "function" }] }),
            json!({ "do": "press", "text": "Buy Robux" }),
            json!({ "do": "fire_bindable", "event": "A.B", "side": "server", "args": ["PurchaseItem"] }),
            json!({ "do": "hold", "seconds": 999 }),
            json!({ "do": "prompt" }),
            json!({ "do": "prompt", "text": "Buy Robux" }),
            json!({ "do": "prompt", "at": "~AdminPanel" }),
            json!({ "do": "teleport", "to": "~Plot.Spawn" }),
            json!({ "do": "fire_client", "remote": "~Event", "args": [] }),
            json!({ "do": "set_attribute", "on": "~Plot", "name": "A", "value": 1 }),
            json!({ "do": "fire_client", "remote": "A.B", "args": [{ "$": "instance", "path": "~Plot" }] }),
            json!({ "do": "play", "seconds": 5 }),
        ] {
            assert!(step_line(&bad).is_err(), "{bad}");
        }
    }

    const TRIGGER: &str = include_str!("../../../../packages/director/src/trigger.luau");
    fn shipped() -> Templates {
        Templates {
            director: norm(include_str!("../../../../packages/director/src/director.luau")),
            next: norm(include_str!("../../../../packages/director/src/next.luau")),
            trigger: norm(TRIGGER),
        }
    }
    fn args(code: &str, dm: &str) -> Value {
        json!({ "code": code, "datamodel_type": dm, "studio_id": "s" })
    }
    /// Built output passes; the bare template, one changed byte on any line, an extra line or code in the data line does not.
    fn guards(t: &Templates, code: &str, dm: &str, var: &str) {
        assert!(exec_ok(t, &args(code, dm)), "{var} refused");
        assert!(!exec_ok(t, &args(code, "Edit")));
        let data = format!("{var} = {{");
        assert_eq!(code.matches(&data).count(), 1 + code.matches(&format!("local {data}}}")).count());
        let lines: Vec<&str> = code.split('\n').collect();
        let at = lines.iter().position(|l| l.starts_with(&data)).unwrap();
        let with = |i: usize, l: String| { let mut v: Vec<String> = lines.iter().map(|s| s.to_string()).collect(); v[i] = l; v.join("\n") };
        for i in (0..lines.len()).filter(|i| *i != at) {
            assert!(!exec_ok(t, &args(&with(i, format!("{} ", lines[i])), dm)), "{var} line {i}");
        }
        for bad in [
            format!("{code}\nprint(1)"), format!("print(1)\n{code}"),
            with(at, format!("{}\nprint(1)", lines[at])),
            with(at, lines[at].replacen(&data, &format!("{data}a=f(),"), 1)),
            with(at, lines[at].replacen(&data, &format!("{var} = f() or {{"), 1)),
            with(at, format!("{};print(1)", lines[at])), with(at, format!("{} --x", lines[at])),
            with(at, format!("--[[{var}]]")), "print(1)".into(),
        ] {
            assert!(!exec_ok(t, &args(&bad, dm)), "{var}: {}", bad.lines().nth(at).unwrap_or(&bad));
        }
    }
    #[test]
    fn shipped_templates_pass_only_untouched() {
        let t = shipped();
        let start = director_code(&t, "start", &json!({ "maxSeconds": 150, "seed": 7, "run": 2147483647 })).unwrap();
        guards(&t, &start, "Client", "CONFIG");
        assert!(!exec_ok(&t, &args(&start, "Server")));
        for p in [
            json!({ "seq": 1, "kind": "goTo", "target": 3 }), json!({ "seq": 2, "kind": "pressed", "target": 12 }), json!({ "seq": 3, "kind": "wait", "secs": 2.5 }),
            json!({ "seq": 4, "kind": "camera", "style": "orbit" }), json!({ "seq": 999999, "kind": "stop" }),
        ] {
            guards(&t, &director_code(&t, "next", &p).unwrap(), "Client", "ACTION");
        }
        for s in [
            json!({ "do": "hold", "seconds": 60 }), json!({ "do": "watch", "seconds": 3.4 }), json!({ "do": "report" }), json!({ "do": "read", "id": "throw" }),
            json!({ "do": "teleport", "to": "Workspace.UrbanMap.Spawn 1" }), json!({ "do": "press", "text": "THROW! (x2)" }),
            json!({ "do": "record", "id": "throw", "remote": "A.B", "take": 2, "argIs": { "index": 1, "equals": "Active" } }),
            json!({ "do": "fire_client", "remote": "ReplicatedStorage.Net.Event", "args": ["Active", [{ "Id": 1, "Plan": { "D": 5, "Hops": [1, 2] }, "Far": 1e-9, "None": null, "At": { "$": "serverNow", "plus": 1 } }]] }),
            json!({ "do": "fire_client", "remote": "A.B", "args": ["\"}) os.exit() --[[ ]]\n"] }),
            json!({ "do": "fire_server", "remote": "A.B", "args": [true, { "$": "player" }] }), json!({ "do": "fire_bindable", "event": "A.B", "side": "server", "args": [] }),
            json!({ "do": "set_attribute", "name": "EventEndsAt", "value": { "$": "serverNow", "plus": 60 } }),
            json!({ "do": "look", "at": { "x": 1, "y": -2.5, "z": 0 } }), json!({ "do": "equip", "tool": "Sword" }),
            json!({ "do": "teleport", "to": "~My Plot" }), json!({ "do": "look", "at": "~Boss" }),
            json!({ "do": "prompt", "at": "~Oven", "text": "Cook (x2)!" }), json!({ "do": "prompt", "text": "Open" }),
        ] {
            let (dm, code) = trigger_code(&t, &s).unwrap();
            guards(&t, &code, dm, "STEP");
            // Of the client steps only teleport may also run on the server.
            assert_eq!(exec_ok(&t, &args(&code, "Server")), dm == "Server" || s["do"] == "teleport", "{s}");
        }
    }
    #[test]
    fn a_week_recording_is_not_cut_short() {
        let t = shipped();
        for (ask, got) in [(375, "maxSeconds=375"), (9999, "maxSeconds=900")] {
            assert!(director_code(&t, "start", &json!({ "maxSeconds": ask, "run": 1 })).unwrap().contains(got), "{ask}");
        }
    }
    #[test]
    fn director_refuses_bad_params() {
        let t = shipped();
        for (k, p) in [
            ("start", json!({ "run": 0 })), ("start", json!({})), ("run", json!({ "run": 1 })), ("next", json!({ "seq": 1, "kind": "os" })),
            ("next", json!({ "kind": "stop" })), ("next", json!({ "seq": 1, "kind": "camera", "style": "up" })), ("next", json!({ "seq": 1, "kind": "goTo", "target": 0 })),
        ] {
            assert!(director_code(&t, k, &p).is_err(), "{k} {p}");
        }
    }
    #[test]
    fn deny_list_matches_the_shared_table_and_luau() {
        let names: Value = serde_json::from_str(include_str!("../../../../packages/shared/src/deny-names.json")).unwrap();
        for (k, want) in [("refused", true), ("allowed", false)] {
            for n in names[k].as_array().unwrap() {
                assert_eq!(denied(n.as_str().unwrap()), want, "{n}");
            }
        }
        for (name, list) in [("DENY_PARTS", DENY_PARTS), ("DENY_WORDS", DENY_WORDS)] {
            let body = TRIGGER.split_once(&format!("local {name} = {{")).unwrap().1.split_once('}').unwrap().0;
            let luau: Vec<&str> = body.split('"').skip(1).step_by(2).collect();
            assert_eq!(luau, list, "{name}");
        }
    }
}
