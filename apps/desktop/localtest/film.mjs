// Internal tool: films takes of a game in the open Roblox Studio over Studio MCP. Not shipped in the app.
//   node apps/desktop/localtest/film.mjs <takes.mjs> [--only T1,T2] [--keep-playing] [--attach]
//   --attach films in the play test you already started yourself: it neither starts nor stops it, and runs the setup once.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

/** tool -> datamodels it may target (null = it takes none). Never "Edit": this tool only touches the play test. */
const ALLOWED = {
  list_roblox_studios: null, get_studio_state: null, start_stop_play: null,
  video_capture: ["Client"], execute_luau: ["Client", "Server"], user_keyboard_input: ["Client"],
};
export function check(tool, args = {}) {
  if (!Object.hasOwn(ALLOWED, tool)) throw new Error(`tool not allowed: ${tool}`);
  if (ALLOWED[tool] && !ALLOWED[tool].includes(args.datamodel_type)) throw new Error(`${tool} not allowed on datamodel ${args.datamodel_type}`);
}

const textOf = (r) => (r?.content ?? []).map((c) => c.text ?? "").join("\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const KIND = ["client", "server", "keys", "wait"];
const CHUNK_MS = 9000;

/** Put in front of the user's first line, so its line numbers stay. */
const prelude = (attr) => `local function ev(kind, strength, text) workspace:SetAttribute("${attr}", (workspace:GetAttribute("${attr}") or "") .. game:GetService("HttpService"):JSONEncode({ t = workspace:GetServerTimeNow(), kind = kind, strength = strength, text = text }) .. "\\n") end; `;

const SPAWNED = `local p = game:GetService("Players").LocalPlayer local t = os.clock() while not (p.Character and p.Character:FindFirstChild("HumanoidRootPart")) do if os.clock() - t > 30 then error("Your character never spawned.") end task.wait(0.2) end return "ok"`;

/** One keyboard call per chunk of at most 9 s: presses of all keys merged by time, waits between them. */
export function keyChunks(keys, secs) {
  const end = Math.round(secs * 1000);
  const presses = keys.flatMap(({ key, every }) => {
    const step = Math.max(50, Math.round(every * 1000));
    return Array.from({ length: Math.ceil(end / step) }, (_, i) => ({ t: i * step, key }));
  }).sort((a, b) => a.t - b.t);
  const chunks = [];
  for (let from = 0; from < end; from += CHUNK_MS) {
    const to = Math.min(end, from + CHUNK_MS), actions = [];
    let at = from;
    const until = (t) => { if (t > at) actions.push({ action: "wait", wait_time_ms: t - at }); at = t; };
    for (const p of presses.filter((p) => p.t >= from && p.t < to)) { until(p.t); actions.push({ action: "keyPress", key_code: p.key }); }
    until(to);
    chunks.push(actions);
  }
  return chunks;
}

function parseLog(text) {
  try { const j = JSON.parse(text); if (typeof j === "string") text = j; } catch { /* plain lines */ }
  return text.split("\n").flatMap((l) => {
    try { const e = JSON.parse(l.slice(l.indexOf("{"), l.lastIndexOf("}") + 1)); return typeof e.t === "number" ? [e] : []; } catch { return []; }
  });
}

function validate(t, only) {
  if (!t?.placeId || !t.outDir || !Array.isArray(t.takes)) throw new Error("The takes file needs placeId, outDir and takes.");
  for (const take of t.takes) if (!/^[\w-]+$/.test(take.id) || !Array.isArray(take.steps)) throw new Error(`Bad take "${take.id}": it needs a simple id and steps.`);
  for (const s of [t.setup, ...t.takes.flatMap((x) => [x.before, x.steps, x.after])].flatMap((x) => x ?? [])) {
    if (!KIND.some((k) => s[k] !== undefined)) throw new Error(`Unknown step: ${JSON.stringify(s)}`);
  }
  const unknown = (only ?? []).filter((id) => !t.takes.some((x) => x.id === id));
  if (unknown.length) throw new Error(`No such take: ${unknown.join(", ")}`);
}

export async function film({ takes, call, log = console.log, only, keepPlaying = false, attach = false }) {
  validate(takes, only);
  let studio;
  const tool = async (name, args = {}, timeoutMs) => {
    check(name, args);
    return call(name, studio ? { ...args, studio_id: studio } : args, timeoutMs);
  };
  const luau = async (datamodel_type, code, timeout = 110) => textOf(await tool("execute_luau", { datamodel_type, code, timeout }, (timeout + 20) * 1000));
  const step = async (s) => {
    if (s.client !== undefined) await luau("Client", prelude("BR_LogC") + s.client, s.timeout);
    else if (s.server !== undefined) await luau("Server", prelude("BR_LogS") + s.server, s.timeout);
    else if (s.keys) for (const actions of keyChunks(s.keys, s.secs)) await tool("user_keyboard_input", { datamodel_type: "Client", actions });
    else await sleep(s.wait * 1000);
  };
  const steps = async (list = []) => { for (const s of list) await step(s); };
  const capture = (is_start) => tool("video_capture", { is_start, datamodel_type: "Client" });

  let list = [];
  try { list = JSON.parse(textOf(await tool("list_roblox_studios"))).studios ?? []; } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
  const hit = list.find((s) => Number(s.placeId) === Number(takes.placeId));
  if (!hit) throw new Error("Open the game in Roblox Studio first.");
  if (!attach && String(hit.mode).toLowerCase() !== "edit") throw new Error("Stop the play test in Studio first.");
  studio = hit.id;
  const outDir = resolve(takes.outDir.replace(/^~(?=$|[\\/])/, homedir()));
  mkdirSync(outDir, { recursive: true });

  const failed = [];
  let started = false, recording = false;
  const stopCapture = async () => {
    if (!recording) return;
    recording = false;
    await capture(false).catch((e) => log(`could not stop the capture: ${e.message}`));
  };
  try {
    started = !attach;
    if (started) await tool("start_stop_play", { is_start: true });
    for (const t0 = Date.now(); ; await sleep(1000)) {
      const state = textOf(await tool("get_studio_state"));
      if (state.includes("Client") && state.includes("Server")) break;
      if (Date.now() - t0 > 60_000) throw new Error("Studio took too long to start the play test.");
    }
    await luau("Client", SPAWNED);
    if (!attach || !(await luau("Client", `return tostring(workspace:GetAttribute("BR_Setup"))`)).includes("true")) await steps(takes.setup);
    if (attach) await luau("Client", `workspace:SetAttribute("BR_Setup", true)`);

    for (const take of takes.takes.filter((t) => !only || only.includes(t.id))) {
      log(`take ${take.id}...`);
      try {
        await steps(take.before);
        await luau("Client", `workspace:SetAttribute("BR_LogC", "")`);
        await luau("Server", `workspace:SetAttribute("BR_LogS", "")`);
        await capture(true);
        recording = true;
        const t0 = parseFloat(/\d+(\.\d+)?(e\+?\d+)?/.exec(await luau("Client", "return workspace:GetServerTimeNow()"))?.[0]);
        if (!Number.isFinite(t0)) throw new Error("Could not read the game clock.");
        await steps(take.steps);
        recording = false;
        const video = JSON.parse(textOf(await capture(false))).artifacts?.video;
        if (!video) throw new Error("The capture gave no video.");
        copyFileSync(video, join(outDir, `${take.id}.mp4`)); // the next capture deletes it
        // The wait lets the server's lines reach the client.
        const events = parseLog(await luau("Client", `task.wait(0.5) return (workspace:GetAttribute("BR_LogC") or "") .. (workspace:GetAttribute("BR_LogS") or "")`))
          .map(({ t, kind, strength, text }) => ({ atS: Math.round(Math.max(0, t - t0) * 10) / 10, kind, strength, text }))
          .sort((a, b) => a.atS - b.atS);
        writeFileSync(join(outDir, `${take.id}.events.json`), JSON.stringify({ events }, null, 2));
        await steps(take.after);
        log(`take ${take.id}: ${events.length} events`);
      } catch (e) {
        failed.push(take.id);
        log(`take ${take.id} FAILED: ${e.message}`);
        await stopCapture();
        // The next take must not start inside this one's cook view or camera.
        await steps(take.after).catch((x) => log(`clean-up of ${take.id}: ${x.message}`));
      }
    }
  } finally {
    await stopCapture();
    if (started && !keepPlaying) await tool("start_stop_play", { is_start: false }).catch((e) => log(`could not stop the play test: ${e.message}`));
  }
  return { failed };
}

/** Same search as mcp_binary() in src-tauri/src/mcp.rs. */
function mcpBinary() {
  if (process.env.BLOXREEL_STUDIO_MCP) return process.env.BLOXREEL_STUDIO_MCP;
  if (process.platform !== "win32") {
    const rel = "RobloxStudio.app/Contents/MacOS/StudioMCP";
    return [join("/Applications", rel), join(homedir(), "Applications", rel)].find((p) => existsSync(p));
  }
  const versions = join(process.env.LOCALAPPDATA ?? "", "Roblox", "Versions");
  if (!existsSync(versions)) return undefined;
  const all = readdirSync(versions).map((d) => join(versions, d));
  // Old version folders keep a stale StudioMCP.exe: prefer folders that also hold Studio itself.
  const pick = (dirs) => dirs.map((d) => join(d, "StudioMCP.exe")).filter((p) => existsSync(p)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  return pick(all.filter((d) => existsSync(join(d, "RobloxStudioBeta.exe")))) ?? pick(all);
}

/** call(tool, args, timeoutMs) over our own StudioMCP process; call.close() ends that process only. */
export async function connect() {
  const bin = mcpBinary();
  if (!bin) throw new Error("Studio MCP was not found. Turn it on in Studio's Assistant settings.");
  const child = spawn(bin, ["--stdio"], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  const gone = "Roblox Studio stopped answering. Restart Studio and try again.";
  const waiting = new Map();
  let id = 0, dead = false;
  const die = () => { dead = true; for (const w of waiting.values()) w({ error: gone }); };
  child.on("error", die).on("exit", die);
  child.stdin.on("error", () => {});
  createInterface({ input: child.stdout }).on("line", (line) => {
    let v;
    try { v = JSON.parse(line); } catch { return; }
    waiting.get(v.id)?.(v);
  });
  const send = (msg) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);
  const request = (method, params, timeoutMs = 120_000) => new Promise((res, rej) => {
    if (dead) return rej(new Error(gone));
    const n = ++id;
    const done = (v) => {
      clearTimeout(timer);
      waiting.delete(n);
      if (v.error) rej(new Error(typeof v.error === "string" ? v.error : JSON.stringify(v.error)));
      else res(v.result);
    };
    const timer = setTimeout(() => done({ error: gone }), timeoutMs);
    waiting.set(n, done);
    send({ id: n, method, params });
  });
  const call = async (name, args, timeoutMs) => {
    const r = await request("tools/call", { name, arguments: args }, timeoutMs);
    if (r?.isError) throw new Error(textOf(r).slice(0, 300));
    return r;
  };
  call.close = () => child.kill();
  try {
    await request("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "bloxreel-film", version: "0.1.0" } });
  } catch (e) { child.kill(); throw e; }
  send({ method: "notifications/initialized" });
  return call;
}

async function main(argv) {
  let file = "", only, keepPlaying = false, attach = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--keep-playing") keepPlaying = true;
    else if (argv[i] === "--attach") attach = true;
    else if (argv[i] === "--only" && argv[i + 1]) only = argv[++i].split(",");
    else if (argv[i].startsWith("--") || file) throw new Error(`Unknown option: ${argv[i]}`);
    else file = argv[i];
  }
  if (!file) throw new Error("Usage: node film.mjs <takes.mjs> [--only T1,T2] [--keep-playing] [--attach]");
  const takes = (await import(pathToFileURL(resolve(file)).href)).default;
  const call = await connect();
  try {
    const { failed } = await film({ takes, call, only, keepPlaying, attach });
    if (failed.length) throw new Error(`Failed takes: ${failed.join(", ")}`);
  } finally {
    call.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
