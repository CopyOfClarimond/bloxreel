// Downloads static ffmpeg + ffprobe into src-tauri/binaries as Tauri sidecars
// (name-<target-triple>[.exe]). Run by CI. Usage: node scripts/fetch-ffmpeg.mjs <windows|macos>
// verify: every URL below against the vendor page, and the licence (prefer LGPL builds; GPL builds
//   force GPL obligations on our installer). drawtext needs freetype in the build.
import { mkdirSync, mkdtempSync, copyFileSync, chmodSync, readdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../src-tauri/binaries/", import.meta.url));
mkdirSync(bin, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), "ff-"));
const sh = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });
const get = (url, out) => sh("curl", ["-fsSL", "-o", out, url]);
const unzip = (zip, dir) => { mkdirSync(dir, { recursive: true }); sh("tar", ["-xf", zip, "-C", dir]); };
const find = (dir, name) => {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { const r = find(p, name); if (r) return r; }
    else if (e === name) return p;
  }
};

const target = process.argv[2];
if (target === "windows") {
  const triple = "x86_64-pc-windows-msvc";
  get("https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-lgpl.zip", join(tmp, "w.zip"));
  unzip(join(tmp, "w.zip"), join(tmp, "w"));
  for (const n of ["ffmpeg", "ffprobe"]) copyFileSync(find(join(tmp, "w"), `${n}.exe`), join(bin, `${n}-${triple}.exe`));
} else if (target === "macos") {
  // Universal sidecar = lipo(x64 evermeet, arm64 osxexperts). Both are static builds.
  const urls = {
    x64: { ffmpeg: "https://evermeet.cx/ffmpeg/getrelease/zip", ffprobe: "https://evermeet.cx/ffmpeg/getrelease/ffprobe/zip" },
    arm64: { ffmpeg: "https://www.osxexperts.net/ffmpeg71arm.zip", ffprobe: "https://www.osxexperts.net/ffprobe71arm.zip" },
  };
  for (const n of ["ffmpeg", "ffprobe"]) {
    const parts = [];
    for (const arch of ["x64", "arm64"]) {
      const z = join(tmp, `${n}-${arch}.zip`);
      get(urls[arch][n], z);
      unzip(z, join(tmp, `${n}-${arch}`));
      parts.push(find(join(tmp, `${n}-${arch}`), n));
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
