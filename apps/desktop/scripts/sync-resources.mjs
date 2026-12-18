// Copies the Director .luau files from packages/director into the Tauri resources.
// build.rs hashes them at compile time; the Rust side refuses any other Luau.
// `--stub` also creates empty ffmpeg sidecar placeholders so `cargo check` can run.
import { mkdirSync, writeFileSync, existsSync, cpSync, rmSync } from "node:fs";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const dest = here("../src-tauri/resources/director/");
mkdirSync(dest, { recursive: true });
// Timestamps are kept so an unchanged file does not make cargo build the app again on every start.
for (const f of ["director.luau", "next.luau", "trigger.luau"]) cpSync(here(`../../../packages/director/src/${f}`), dest + f, { preserveTimestamps: true });

// Caption font, pop SFX and music (repo-root assets/) ship inside the app as resources/assets/.
const assetsDest = here("../src-tauri/resources/assets/");
rmSync(assetsDest, { recursive: true, force: true });
cpSync(here("../../../assets/"), assetsDest, { recursive: true, preserveTimestamps: true, filter: (s) => !s.endsWith(".md") });

// Licence texts of everything inside the app. The test kit has the file in assets/ already.
const notices = here("../../web/public/third-party-notices.txt");
if (existsSync(notices)) cpSync(notices, assetsDest + "THIRD-PARTY-NOTICES.txt", { preserveTimestamps: true });
if (!existsSync(assetsDest + "THIRD-PARTY-NOTICES.txt")) throw new Error("third-party-notices.txt is missing: run node scripts/notices.mjs in the repo root");

if (process.argv.includes("--stub")) {
  const triple = /host: (\S+)/.exec(execSync("rustc -vV", { encoding: "utf8" }))[1];
  const ext = triple.includes("windows") ? ".exe" : "";
  mkdirSync(here("../src-tauri/binaries/"), { recursive: true });
  for (const n of ["ffmpeg", "ffprobe"]) {
    const p = here(`../src-tauri/binaries/${n}-${triple}${ext}`);
    if (!existsSync(p)) writeFileSync(p, "");
  }
}
