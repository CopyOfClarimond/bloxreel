// Starts the local server and the app. Both launchers ("Start BloxReel") end here, after they checked Node and Rust.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, readdirSync, readFileSync, statfsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const desktop = join(root, "apps", "desktop");
const win = process.platform === "win32", mac = process.platform === "darwin";
const kit = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name === "bloxreel-test-kit";
const API = "http://127.0.0.1:3199";
const logFile = join(root, kit ? "start-log.txt" : "apps/desktop/localtest/dist/start-log.txt");

const tail = [];
let log;
const plain = (s) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
const note = (text) => {
  for (const l of text.split(/[\r\n]+/)) {
    const line = plain(l).replaceAll(homedir(), "~").trimEnd();
    if (!line || /^\s*Building \[/.test(line)) continue;
    log?.write(line + "\n");
    tail.push(line);
    if (tail.length > 60) tail.shift();
  }
};
const say = (s) => { console.log(`  ${s}`); note(s); };
const fail = (what) => {
  const text = `BloxReel could not start: ${what}\n\n${tail.slice(-40).join("\n")}\n`;
  console.error(`\n  ${"-".repeat(60)}\n${tail.slice(-25).map((l) => `  ${l}`).join("\n")}\n\n  PROBLEM: ${what}`);
  const copy = spawnSync(win ? "clip" : "pbcopy", { input: text });
  if (!copy.error && copy.status === 0) console.error("  The details are copied. Paste them in a message to berko.\n");
  process.exit(1);
};

/** Runs a setup step. Its output goes to the log; the screen shows one line with the time. */
function step(label, cmd, args, count) {
  return new Promise((res) => {
    const t0 = Date.now();
    let n = 0;
    const line = () => `  ${label}${n ? ` (${n} parts done)` : ""} ${Math.floor((Date.now() - t0) / 60000)}:${String(Math.floor((Date.now() - t0) / 1000) % 60).padStart(2, "0")}   `;
    const t = process.stdout.isTTY ? setInterval(() => process.stdout.write(`\r${line()}`), 500) : undefined;
    if (!t) console.log(`  ${label}`);
    const p = spawn(cmd, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    for (const s of [p.stdout, p.stderr]) s.setEncoding("utf8").on("data", (d) => { if (count) n += d.split(count).length - 1; note(d); });
    p.on("error", (e) => { clearInterval(t); note(String(e)); res(false); });
    p.on("close", (code) => { clearInterval(t); if (t) process.stdout.write(`\r${line()}\n`); res(code === 0); });
  });
}

async function main() {
  if (Number(process.versions.node.split(".")[0]) < 22) fail("Node.js 22 or newer is needed. Install it from https://nodejs.org");
  const exe = join(process.env.CARGO_TARGET_DIR || join(desktop, "src-tauri", "target"), "debug", `bloxreel-desktop${win ? ".exe" : ""}`);

  const busy = await fetch(`${API}/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json(), (e) => (e.cause?.code === "ECONNREFUSED" ? null : {}));
  if (busy?.app === "bloxreel-test") {
    // A second copy of the app only brings the first one to the front, then ends.
    if (existsSync(exe)) spawnSync(exe, { env: { ...process.env, BLOXREEL_API: API }, stdio: "ignore", timeout: 10_000 });
    console.log("  BloxReel is already open. Look for its window, or its icon in the menu bar.");
    return;
  }
  if (busy) fail("another program uses port 3199. Restart the computer and try again.");
  log = createWriteStream(logFile);

  const first = !existsSync(exe);
  const free = statfsSync(root);
  if (first && free.bavail * free.bsize < 8e9) fail("the disk is almost full. Free up at least 8 GB and try again.");

  // 1. Packages. In the real repo this never touches node_modules.
  if (kit) {
    const stamp = join(root, "node_modules", ".bloxreel-lock");
    const want = createHash("sha256").update(readFileSync(join(root, "package-lock.json"))).update(process.arch).digest("hex");
    if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== want) {
      const npm = win ? ["cmd.exe", ["/d", "/s", "/c", "npm ci --no-audit --no-fund"]] : ["npm", ["ci", "--no-audit", "--no-fund"]];
      if (!(await step("Getting the app's parts, about a minute...", ...npm))) fail("downloading the app's parts did not work. Check the internet and try again.");
      writeFileSync(stamp, want);
    }
  } else if (!existsSync(join(root, "node_modules"))) fail("run npm ci in the repo first.");

  // 2. ffmpeg, the program that cuts the video.
  const bin = join(desktop, "src-tauri", "binaries");
  const ready = () => ["ffmpeg", "ffprobe"].every((n) => {
    const f = existsSync(bin) && readdirSync(bin).find((x) => x.startsWith(`${n}-`) && x.includes(win ? "windows" : `${process.arch === "arm64" ? "aarch64" : "x86_64"}-apple`));
    return f && spawnSync(join(bin, f), ["-version"], { stdio: "ignore" }).status === 0;
  });
  if (!ready() && !((await step("Getting the video cutter...", process.execPath, [join(desktop, "scripts", "fetch-ffmpeg.mjs"), win ? "windows" : "macos", "--native"])) && ready()))
    fail("downloading the video cutter did not work. Check the internet, wait five minutes and try again.");

  // The helper records the voice and cuts new versions with the same ffmpeg.
  for (const n of ["ffmpeg", "ffprobe"]) {
    const own = readdirSync(bin).find((x) => x.startsWith(`${n}-`) && x.includes(win ? "windows" : `${process.arch === "arm64" ? "aarch64" : "x86_64"}-apple`));
    if (own) process.env[`BLOXREEL_${n.toUpperCase()}`] = join(bin, own);
  }

  // 3. Our server, then the app.
  if (existsSync(join(root, "packages", "brain"))) await (await import("./build.mjs")).buildServer();
  const { startServer } = await import("./dist/server.mjs");
  const server = await startServer({ open: !process.env.BLOXREEL_NO_OPEN }).catch((e) => fail(`the helper did not start (${e.code ?? e.message}).`));

  say(first ? "Building the app. The first time takes 5 to 10 minutes, later starts take seconds." : "Opening the app...");
  const t0 = Date.now();
  const app = spawn(process.execPath, [join(root, "node_modules", "@tauri-apps", "cli", "tauri.js"), "dev", "--no-watch"], {
    cwd: desktop, env: { ...process.env, BLOXREEL_API: API, CARGO_TERM_COLOR: "never" }, stdio: ["ignore", "pipe", "pipe"],
  });
  // Filming takes minutes without a key press: keep the Mac awake while the app is open.
  if (mac) spawn("caffeinate", ["-di", "-w", String(process.pid)], { stdio: "ignore" }).on("error", () => {});
  let open = false, built = "", seen = "";
  const clock = process.stdout.isTTY ? setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    if (!open) process.stdout.write(`\r  ${built ? `Building: ${built}%, ` : ""}${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}   `);
  }, 500) : undefined;
  for (const s of [app.stdout, app.stderr]) {
    s.setEncoding("utf8").on("data", (raw) => {
      const d = plain(raw);
      note(d);
      const n = [...d.matchAll(/\] (\d+)\/(\d+)/g)].at(-1);
      if (n) built = Math.floor((100 * n[1]) / n[2]);
      // From here on everything the app prints is shown as it is: that is where errors appear.
      if (open) return void process.stdout.write(d.replace(/^(?=.)/gm, "  "));
      seen = (seen + d).slice(-2000); // a line can arrive in two pieces
      if (!/^\s*Running [`"].*bloxreel-desktop/m.test(seen)) return;
      open = true;
      clearInterval(clock);
      console.log(`\r  BloxReel is open. Keep this window open while you use it.          `);
      console.log(`  Your videos are saved in ${server.outDir.replace(homedir(), "~")}\n`);
    });
  }
  const end = () => { clearInterval(clock); server.close(); };
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { app.kill(); end(); process.exit(0); });
  app.on("error", (e) => { end(); fail(e.message); });
  app.on("close", (code) => {
    end();
    if (!open) fail(code === 0 ? "the app closed before it opened." : "building the app did not work.");
    if (code) fail(`the app stopped by itself (code ${code}).`);
    console.log("\n  BloxReel is closed. You can close this window.\n");
    process.exit(0);
  });
}
main().catch((e) => fail(e?.message ?? String(e)));
