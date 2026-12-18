// Downloads static ffmpeg + ffprobe into src-tauri/binaries as Tauri sidecars
// (name-<target-triple>[.exe]). Run by CI. Usage: node scripts/fetch-ffmpeg.mjs <windows|macos> [--native]
// --native (test kit): only this Mac's own processor type, half the download and no lipo.
// GPL builds on purpose: the edit needs libx264, which LGPL builds leave out ("Unknown encoder 'libx264'" on every Windows PC, found 2026-12-16).
// ffmpeg ships as a separate program, so only ffmpeg itself is under the GPL: assets/FFMPEG-LICENSE.txt goes into the installer.
import { mkdirSync, mkdtempSync, copyFileSync, chmodSync, readdirSync, readFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../src-tauri/binaries/", import.meta.url));
mkdirSync(bin, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "ff-"));
const sh = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });
// Fixed releases (FFmpeg 9.1) with the SHA-256 of each zip. To update: change url and hash together, after checking the publisher's own checksum.
// Windows: a month-end build, the ones that project keeps online.
const PINNED = {
  windows: ["https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/ffmpeg-n9.1-7-gb19b76de55-win64-gpl-9.1.zip", "9eed0a1d7afe36f2ecb44c03104a545c62ef87cc017f7d862ea18bffe0204a14"],
  "arm64-ffmpeg": ["https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/ffmpeg.zip", "1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1"],
  "arm64-ffprobe": ["https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/ffprobe.zip", "6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd"],
  "amd64-ffmpeg": ["https://ffmpeg.martin-riedl.de/download/macos/amd64/1795212433_9.1/ffmpeg.zip", "35b3d82cccc2c1d644d49d15f5e57eb913a08ef68f798042c90eecec62c51f1e"],
  "amd64-ffprobe": ["https://ffmpeg.martin-riedl.de/download/macos/amd64/1795212433_9.1/ffprobe.zip", "41ca7b7cba7992e33f1da3f1bf54db8ec103a4d387b1bfac3162062e8b1074ad"],
};
/** Downloads a pinned zip. A file with another hash is never unpacked or run. */
const get = (name, out) => {
  const [url, want] = PINNED[name];
  sh("curl", ["-fsSL", "--retry", "4", "--retry-delay", "5", "--retry-all-errors", "-o", out, url]);
  const got = createHash("sha256").update(readFileSync(out)).digest("hex");
  if (got !== want) throw new Error(`The ffmpeg download is not the file we checked, so it was not used.\n  ${url}\n  expected ${want}\n  got      ${got}`);
};
const unzip = (zip, dir) => { mkdirSync(dir, { recursive: true }); sh("tar", ["-xf", zip, "-C", dir]); };
const find = (dir, name) => {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { const r = find(p, name); if (r) return r; }
    else if (e === name) return p;
  }
};

const target = process.argv[2];
const native = target === "macos" && process.argv.includes("--native") && (process.arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin");
let exe = join(bin, target === "windows" ? "ffmpeg-x86_64-pc-windows-msvc.exe" : "ffmpeg-universal-apple-darwin");
if (target === "windows") {
  const triple = "x86_64-pc-windows-msvc";
  get("windows", join(tmp, "w.zip"));
  unzip(join(tmp, "w.zip"), join(tmp, "w"));
  for (const n of ["ffmpeg", "ffprobe"]) copyFileSync(find(join(tmp, "w"), `${n}.exe`), join(bin, `${n}-${triple}.exe`));
} else if (target === "macos") {
  // Universal sidecar = lipo(amd64, arm64) of martin-riedl.de static release builds (each zip holds one binary).
  for (const n of ["ffmpeg", "ffprobe"]) {
    const parts = [];
    for (const arch of native ? [process.arch === "arm64" ? "arm64" : "amd64"] : ["amd64", "arm64"]) {
      const z = join(tmp, `${n}-${arch}.zip`);
      get(`${arch}-${n}`, z);
      unzip(z, join(tmp, `${n}-${arch}`));
      parts.push(find(join(tmp, `${n}-${arch}`), n));
    }
    if (native) {
      exe = join(bin, `ffmpeg-${native}`);
      copyFileSync(parts[0], join(bin, `${n}-${native}`));
      chmodSync(join(bin, `${n}-${native}`), 0o755);
      continue;
    }
    const out = join(bin, `${n}-universal-apple-darwin`);
    sh("lipo", ["-create", ...parts, "-output", out]);
    chmodSync(out, 0o755);
    // Tauri also looks for the per-arch names when building a single arch.
    copyFileSync(out, join(bin, `${n}-aarch64-apple-darwin`));
    copyFileSync(out, join(bin, `${n}-x86_64-apple-darwin`));
  }
} else {
  throw new Error("usage: fetch-ffmpeg.mjs <windows|macos>");
}

// A build without these would only fail on the user's PC, at the very end of a video.
const list = (what) => execFileSync(exe, ["-hide_banner", what], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
for (const [what, names] of [["-encoders", ["libx264", "aac"]], ["-filters", ["drawtext", "loudnorm", "sidechaincompress", "gblur"]]]) {
  const out = list(what);
  for (const n of names) if (!out.includes(` ${n} `)) throw new Error(`this ffmpeg build has no ${n}`);
}
