# BloxReel desktop (Tauri v2)

Tray app: device-link sign-in, Studio MCP (allowlisted), Director (hash-checked), local ffmpeg edit, resumable upload.

## Run
```
npm install                       # repo root
npm --workspace @bloxreel/desktop run dev
```
Needs Rust + on Windows the MSVC Build Tools (see HANDOFF.md). API base: env `BLOXREEL_API` (runtime or build time), default `http://localhost:3100`.
`cargo check` without ffmpeg binaries: `node scripts/sync-resources.mjs --stub` first.

## Where the rules are enforced (Rust, not UI)
- `src-tauri/src/mcp.rs`: tool allowlist; `execute_luau` only passes exact Director output (same check as `isAllowedLuau` in packages/director). The `.luau` templates ship as Tauri resources (`scripts/sync-resources.mjs` copies them from packages/director) and `build.rs` bakes their SHA-256 into the binary; at start the shipped files are re-hashed and Director is disabled on mismatch.
- `src-tauri/src/api.rs`: only the routes in docs/desktop-api.md, bearer token from the OS keychain (`keyring`), never exposed to the webview. No paid API keys exist in the app.
- Preview window: `content_protected(true)` (Windows `WDA_EXCLUDEFROMCAPTURE`, macOS sharing none).

## ffmpeg
ffmpeg and ffprobe are Tauri **sidecars** (`bundle.externalBin`): files `src-tauri/binaries/{ffmpeg,ffprobe}-<target-triple>[.exe]`, git-ignored.
`scripts/fetch-ffmpeg.mjs <windows|macos>` downloads them in CI (macOS: lipo of x64 + arm64 static builds -> universal). Locally, drop your own binaries with those names.
Licence: use LGPL builds (GPL builds make the installer GPL). The URLs in the script are marked `verify`.
The edit plan and ffmpeg args come from `@bloxreel/editor` (`planEdit`, `buildFfmpegArgs`, imported by subpath so no Node code enters the webview); Rust only runs the sidecar and reports progress.
Caption font, pop SFX and music live in repo-root `assets/` (see `assets/LICENSES.md`; music is CC0). `scripts/sync-resources.mjs` copies them to `src-tauri/resources/assets/`, bundled as `assets/**` (`bundle.resources`), and `pipeline.ts` reads them with `resolveResource`. Music is picked from `assets/music/manifest.json` by `recipe.music.trackId` (exact id, vibe name, else random).

## Unknowns (grep `verify:` / `shortcut:`)
Studio MCP binary path/args, output formats of `list_roblox_studios`, `get_console_output` and `video_capture` (stop), Play start delay, whether `execute_luau` on the Server datamodel works (HANDOFF item 4).
Server contract: docs/desktop-api.md. Rust only allows those exact routes.
