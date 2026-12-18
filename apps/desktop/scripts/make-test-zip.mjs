// Makes bloxreel-test-for-cooldog.zip in the repo root: only what the local test needs, from an allowlist.
// Usage: npm --workspace @bloxreel/desktop run test-zip
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { dirname, extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";
import { buildServer } from "../localtest/build.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const NAME = "bloxreel-test-for-cooldog";
const out = join(root, `${NAME}.zip`);
const D = "apps/desktop/";
const ALLOW = [
  `${D}index.html`, `${D}package.json`, `${D}tsconfig.json`, `${D}vite.config.ts`, `${D}src`, `${D}scripts/fetch-ffmpeg.mjs`, `${D}scripts/sync-resources.mjs`,
  `${D}localtest/start.mjs`, `${D}localtest/dist/server.mjs`,
  ...["Cargo.toml", "Cargo.lock", "build.rs", "tauri.conf.json", "capabilities", "icons", "src"].map((f) => `${D}src-tauri/${f}`),
  ...["director", "editor", "shared"].flatMap((p) => ["package.json", "tsconfig.json", "src"].map((f) => `packages/${p}/${f}`)),
  "assets",
];
const RENAME = { [`${D}localtest/Start BloxReel.command`]: "Start BloxReel.command", [`${D}localtest/Start BloxReel.cmd`]: "Start BloxReel.cmd", "MAC-TEST.md": "READ ME FIRST.txt", "apps/web/public/third-party-notices.txt": "assets/THIRD-PARTY-NOTICES.txt" };
const FORBIDDEN = /(^|\/)(\.env|\.git|\.vercel|\.next|\.claude|node_modules|target|docs|supabase)(\/|\.|$)|(^|\/)(PLAN|COSTS|COOLDOG-REPORT|HANDOFF|LAUNCH|BACKEND|GROWTH|CLAUDE|TOOL-SPEC|FORMATS|HERO-BRIEF|MAC-TEST)\.md$|\.(pem|p12|key)$/i;
const SECRET = /sk-(ant|proj|live)-[\w-]{10,}|sb_secret_\w{10,}|eyJ[\w-]{15,}\.eyJ[\w-]{15,}|-----BEGIN [A-Z ]*PRIVATE KEY|AKIA[0-9A-Z]{16}|gh[pousr]_\w{30,}|github_pat_\w{20,}|whsec_\w{10,}|pdl_(live|sdbx)_\w{10,}|\bre_[A-Za-z0-9]{8,}_\w{10,}|\btr_(dev|prod|stg)_\w{10,}|phc_\w{20,}/;

// A file saved half-way through an edit would give a blank window on the Mac.
execFileSync("npm run typecheck", { cwd: join(root, D), stdio: "inherit", shell: true });
await buildServer();
const tmp = mkdtempSync(join(tmpdir(), "bloxreel-zip-"));
try {
  for (const f of ALLOW) cpSync(join(root, f), join(tmp, f), { recursive: true, preserveTimestamps: true, filter: (s) => !/\.test\.tsx?$/.test(s) });
  for (const [from, to] of Object.entries(RENAME)) cpSync(join(root, from), join(tmp, to));

  // A smaller workspace: npm cuts the real lockfile down to it, so every version stays the one we test with.
  writeFileSync(join(tmp, "package.json"), JSON.stringify({ name: "bloxreel-test-kit", private: true, workspaces: ["apps/desktop", "packages/director", "packages/editor", "packages/shared"] }, null, 2));
  cpSync(join(root, "package-lock.json"), join(tmp, "package-lock.json"));
  execFileSync("npm install --package-lock-only --ignore-scripts --prefer-offline --no-audit --no-fund", { cwd: tmp, stdio: "inherit", shell: true });
  const lock = JSON.parse(readFileSync(join(tmp, "package-lock.json"), "utf8")).packages;
  const real = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8")).packages;
  // npm on Windows has dropped other systems' packages from lockfiles before: then nothing runs on the Mac.
  for (const p of ["@tauri-apps/cli-darwin-arm64", "@rollup/rollup-darwin-arm64", "@esbuild/darwin-arm64"]) if (!lock[`node_modules/${p}`]) throw new Error(`the lockfile has no ${p}`);
  for (const [k, v] of Object.entries(lock)) if (v.version && v.resolved && real[k] && real[k].version !== v.version) throw new Error(`${k} changed version in the kit lockfile`);

  const files = [];
  const walk = (dir) => { for (const e of readdirSync(dir)) { const p = join(dir, e); statSync(p).isDirectory() ? walk(p) : files.push(p); } };
  walk(tmp);
  const entries = files.map((p) => {
    const name = relative(tmp, p).split(sep).join("/");
    if (FORBIDDEN.test(name)) throw new Error(`forbidden file: ${name}`);
    let data = readFileSync(p);
    if (![".png", ".ico", ".icns", ".ttf", ".otf", ".mp3", ".wav"].includes(extname(name))) {
      // A Mac shell cannot read Windows line ends; cmd.exe needs them.
      let text = data.toString("utf8").replaceAll("\r\n", "\n");
      if (name.endsWith(".cmd")) text = text.replaceAll("\n", "\r\n");
      data = Buffer.from(text);
      const hit = SECRET.exec(text);
      if (hit) throw new Error(`looks like a secret in ${name}: ${hit[0].slice(0, 8)}...`);
      for (const me of [homedir(), homedir().replaceAll("\\", "/"), userInfo().username]) if (me.length > 3 && text.includes(me)) throw new Error(`private name or path in ${name}`);
    }
    return { name: `${NAME}/${name}`, data, mode: name.endsWith(".command") ? 0o100755 : 0o100644 };
  });

  // Own writer, because Windows zip tools cannot store the "may run" bit the .command file needs.
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const body = [], index = [];
  let at = 0;
  for (const { name, data, mode } of entries) {
    const n = Buffer.from(name), z = deflateRawSync(data, { level: 9 });
    const common = Buffer.alloc(26); // version, flags (UTF-8 names), method, time, date, crc, sizes, name length, extra length
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x800, 2); common.writeUInt16LE(8, 4); common.writeUInt16LE(time, 6); common.writeUInt16LE(date, 8);
    common.writeUInt32LE(crc32(data), 10); common.writeUInt32LE(z.length, 14); common.writeUInt32LE(data.length, 18); common.writeUInt16LE(n.length, 22);
    body.push(Buffer.from("PK\x03\x04", "latin1"), common, n, z);
    const tail = Buffer.alloc(14); // comment length, disk, internal attributes, mode, offset
    tail.writeUInt32LE((mode << 16) >>> 0, 6); tail.writeUInt32LE(at, 10);
    index.push(Buffer.from("PK\x01\x02", "latin1"), Buffer.from([20, 3]), common, tail, n);
    at += 30 + n.length + z.length;
  }
  const dir = Buffer.concat(index), end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1"); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  if (existsSync(out)) rmSync(out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, Buffer.concat([...body, dir, end]));
  console.log(`${out}\n${entries.length} files, ${(statSync(out).size / 1e6).toFixed(1)} MB. No secrets or private files inside.`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
