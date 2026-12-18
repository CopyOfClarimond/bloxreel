// Writes apps/web/public/third-party-notices.txt: every npm package the website, jobs and desktop app ship, and every Rust crate
// in the desktop app, with its licence text. Run after dependency changes: node scripts/notices.mjs (needs npm install and cargo).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const run = (cmd, opts = {}) => {
  try {
    return execFileSync(cmd, { cwd: root, encoding: "utf8", shell: true, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"], ...opts });
  } catch (e) {
    if (e.stdout) return e.stdout; // npm ls exits 1 on peer warnings but still prints the list
    throw e;
  }
};
const texts = (dir) => (existsSync(dir) ? readdirSync(dir) : []).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f) && !/\.(js|ts|json|html)$/i.test(f))
  .map((f) => { try { return readFileSync(join(dir, f), "utf8").replace(/\r\n/g, "\n").trim(); } catch { return ""; } }).filter(Boolean);

const items = new Map(); // "name version" -> { license, dir }
for (const dir of run("npm ls --omit=dev --all --parseable").split(/\r?\n/)) {
  if (!/[\\/]node_modules[\\/]/.test(dir) || !existsSync(join(dir, "package.json"))) continue;
  const p = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  if (p.name?.startsWith("@bloxreel/") || !p.version || p.private) continue;
  items.set(`${p.name} ${p.version} (npm)`, { license: typeof p.license === "string" ? p.license : p.license?.type ?? p.licenses?.[0]?.type ?? "see text", dir });
}
// Only what is compiled into the Windows app, not build or test tools.
const manifest = "apps/desktop/src-tauri/Cargo.toml";
const meta = JSON.parse(run(`cargo metadata --format-version 1 --locked --filter-platform x86_64-pc-windows-msvc --manifest-path ${manifest}`));
const pkgs = new Map(meta.packages.map((p) => [p.id, p])), nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
const seen = new Set(), todo = [meta.resolve.root];
while (todo.length) {
  const id = todo.pop();
  if (seen.has(id)) continue;
  seen.add(id);
  for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) todo.push(d.pkg);
}
seen.delete(meta.resolve.root);
for (const id of seen) {
  const p = pkgs.get(id);
  items.set(`${p.name} ${p.version} (crate)`, { license: p.license ?? "see text", dir: dirname(p.manifest_path) });
}

const groups = new Map(); // identical licence texts are printed once
let missing = 0;
for (const [name, { license, dir }] of [...items].sort(([a], [b]) => a.localeCompare(b))) {
  const t = texts(dir).join("\n\n");
  if (!t) missing++;
  const key = t || `License: ${license} (the package ships no licence file)`;
  groups.set(key, [...(groups.get(key) ?? []), `${name}: ${license}`]);
}
const line = "-".repeat(78);
writeFileSync(join(root, "apps/web/public/third-party-notices.txt"),
  `Third-party software in BloxReel (website, background jobs and desktop app)\nMade by scripts/notices.mjs. FFmpeg, fonts and music: see the Licenses page.\n\n` +
  [...groups].map(([t, names]) => `${line}\n${names.join("\n")}\n${line}\n\n${t}\n`).join("\n"));
const count = {};
for (const { license } of items.values()) count[license] = (count[license] ?? 0) + 1;
console.log(`${items.size} packages, ${missing} without a licence file`);
console.log(count);
