import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { resolveResource } from "@tauri-apps/api/path";
import music from "../../../assets/music/manifest.json";
import { planEdit } from "@bloxreel/editor/src/plan";
import { buildFfmpegArgs } from "@bloxreel/editor/src/args";
import type { ClipInfo } from "@bloxreel/editor/src/types";
import type { Recipe } from "@bloxreel/shared";
import { buildMoments } from "@bloxreel/director/src/moments";
import { call, errText } from "./api";
import { filming, mcp, probeClip, studioText, textOf, uuid, wait } from "./film";
import { scanAllowed, scanGame } from "./highlights";
import { DISK_FULL, fitRecipeBody, friendlyError, outOfVideos, pickStudio, rawError, recipeFacts, type GameRef } from "./studio";

export type Stage = "waiting" | "scanning" | "recording" | "editing" | "uploading" | "done" | "failed";
export type VideoState = { id: string; stage: Stage; p: number; error?: string; trial?: boolean; previewUrl?: string; note?: string };
type Update = (v: VideoState) => void;

const PREVIEW_WAIT_MS = 15 * 60 * 1000;
const NET_WAITS_S = [2, 5, 10, 20, 30, 60, 60, 60, 60, 60]; // over 6 minutes without internet

async function runVideo(videoId: string, trial: boolean, signal: AbortSignal, up: Update, dir: string, studio: string, gameId: string): Promise<boolean> {
  const set = (stage: Stage, p = 0, extra: Partial<VideoState> = {}) => up({ id: videoId, stage, p, trial, ...extra });
  const jobs = new Set<string>();
  const stopJobs = () => jobs.forEach((job) => void invoke("ffmpeg_cancel", { job }));
  signal.addEventListener("abort", stopJobs, { once: true });
  const ff = async (args: string[], totalS: number) => {
    const job = `ff-${uuid()}`;
    jobs.add(job);
    try { await invoke("ffmpeg_run", { job, args, totalS }); } finally { jobs.delete(job); }
  };
  const files: string[] = []; // everything this video wrote; removed at the end
  let refunded = false;
  const { film, stop } = filming({ videoId, studio, gameId, signal, files, onProgress: (p) => set("recording", p) });
  // After a lost connection the same call sends only the missing parts (upload.rs).
  const upload = async (args: { kind: "clip"; path: string; clip: { id: string } & Record<string, unknown> } | { kind: "final"; path: string; clip: null }) => {
    files.push(`${dir}/uploads/${videoId}-${args.clip?.id ?? "final"}.json`);
    let p = 0;
    set("uploading");
    const un = await listen<{ video: string; p: number }>("upload-progress", (e) => { if (e.payload.video === videoId) set("uploading", p = e.payload.p); });
    try {
      for (let i = 0; ; i++) {
        try { return await invoke("upload_video", { videoId, ...args }); } catch (e) {
          if (i >= NET_WAITS_S.length || !/^(network|http 5)/.test(rawError(e))) throw e;
          set("uploading", p, { note: "Waiting for the internet..." });
          await wait(NET_WAITS_S[i]! * 1000, signal);
        }
      }
    } finally {
      un();
    }
  };

  try {
    set("recording");
    // 1-2. Play the game and record it (film.ts).
    const { recs, infos, final, spans, facts: stats } = await film();

    // 3. Moments -> small files + 3 frames each.
    const cuts = buildMoments(final.events, recs.map(({ id, startT, durS }) => ({ id, startT, durS })), { max: 12, min: 12, shots: final.shots, spans });
    if (!cuts.length) throw new Error("We could not find a good moment to film. Try again.");
    set("editing");
    const small: { id: string; path: string; durS: number; frames: string[]; cut: (typeof cuts)[number] }[] = [];
    for (const [k, cut] of cuts.entries()) {
      const raw = recs.find((r) => r.id === cut.clipId)!;
      const id = uuid(), out = `${dir}/clips/${id}.mp4`;
      files.push(out);
      const len = Math.max(0.5, cut.endS - cut.startS);
      await ff(["-y", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1", "-ss", String(cut.startS), "-t", String(len), "-i", raw.path,
        // Cinema bars of the game's own scene are cut away: they would leave black stripes in a tall picture.
        "-vf", `${cut.span !== undefined && spans[cut.span]!.bars > 0.02 ? `crop=iw:2*floor(ih*${(0.5 - spans[cut.span]!.bars).toFixed(3)}),` : ""}scale=-2:'min(1080,ih)',fps=30`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out], len);
      const info = await probeClip(out);
      if (!(info.durationS >= 1)) continue; // Studio drew nothing here: skip this moment, keep the video
      const frames: string[] = [];
      for (const [n, at] of [0.15, 0.5, 0.85].entries()) {
        const jpg = `${dir}/clips/${id}-${n + 1}.jpg`;
        files.push(jpg);
        await ff(["-y", "-hide_banner", "-loglevel", "error", "-nostats", "-ss", String(Math.max(0, Math.min(info.durationS * at, info.durationS - 0.2))), "-i", out, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "6", jpg], 1);
        frames.push(jpg);
      }
      infos[id] = info;
      small.push({ id, path: out, durS: info.durationS, frames, cut });
      set("editing", (k + 1) / cuts.length);
    }

    if (!small.length) throw new Error("We could not find a good moment to film. Try again.");

    // 4. Upload the small files only (never the ~75 MB raw recordings).
    for (const s of small) await upload({ kind: "clip", path: s.path, clip: { id: s.id, startS: 0, endS: s.durS, signals: s.cut.signals, score: s.cut.score, note: s.cut.note } });

    // 5. The server writes the story from the frames + facts (can take minutes).
    set("editing");
    const frames = await Promise.all(small.map(async (s) => ({ momentId: s.id, score: s.cut.score, jpegs: await invoke<string[]>("read_jpegs", { paths: s.frames }) })));
    const facts = recipeFacts(stats, recs.reduce((a, r) => a + r.durS, 0));
    const r = await call<{ recipe: Recipe; isTrial: boolean }>("/api/videos/recipe", fitRecipeBody(videoId, frames, facts));

    if (r.isTrial) {
      // The server renders the preview. Poll until it is ready.
      const end = Date.now() + PREVIEW_WAIT_MS;
      while (Date.now() < end) {
        try { await wait(5000, signal); } catch { return set("done", 1, { note: "Still rendering. We'll show it on your dashboard." }), true; }
        const s = await call<{ status: string; error?: string; previewUrl?: string }>("/api/videos/status", { videoId }).catch(() => undefined);
        if (!s) continue;
        if (s.status === "ready" && s.previewUrl) return set("done", 1, { previewUrl: s.previewUrl }), true;
        if (s.status === "refunded") refunded = true;
        if (s.status === "failed" || s.status === "refunded") throw new Error(s.error || "We could not make this video.");
      }
      return set("done", 1, { note: "Still rendering. We'll show it on your dashboard." }), true;
    }

    // 6. Paid video: local edit from the small clips (packages/editor: planEdit + buildFfmpegArgs).
    // Font, SFX and music ship as app resources (repo assets/, copied by scripts/sync-resources.mjs).
    // trackId is an exact manifest id, a vibe name, or anything else ("auto"): random track from that vibe / from all.
    const id = r.recipe.music.trackId;
    const pool = music.filter((t) => t.trackId === id).length ? music.filter((t) => t.trackId === id)
      : music.filter((t) => t.vibe === id).length ? music.filter((t) => t.vibe === id) : music;
    const track = pool[Math.floor(Math.random() * pool.length)];
    const assets = {
      fontPath: await resolveResource("assets/fonts/font.ttf"),
      musicPath: track ? await resolveResource(`assets/music/${track.trackId}.mp3`) : undefined,
      sfxDir: await resolveResource("assets/sfx"),
    };
    const plan = planEdit(r.recipe, Object.fromEntries(small.map((s) => [s.id, infos[s.id]!])), assets, {});
    const out = `${dir}/${videoId}-final.mp4`;
    files.push(out);
    const job = `render-${videoId}`;
    jobs.add(job);
    const un = await listen<{ job: string; p: number }>("ffmpeg-progress", (e) => e.payload.job === job && set("editing", e.payload.p));
    try {
      await invoke("ffmpeg_run", { job, args: buildFfmpegArgs(plan, out, "master"), totalS: plan.totalS });
    } finally {
      un(); jobs.delete(job);
    }

    // 7. Resumable upload of the finished video.
    await upload({ kind: "final", path: out, clip: null });
    set("done", 1);
    return true;
  } catch (e) {
    set("failed", 0, { error: errText(e) });
    // Gives the credit back (once). Not-refundable states return 409; cleanup refunds stale reservations after 3 h.
    if (!refunded) { refunded = true; await call("/api/videos/refund", { videoId }).catch(() => {}); }
    return false;
  } finally {
    signal.removeEventListener("abort", stopJobs);
    await stop(); // never leave Studio recording or playing
    // raw + small files and frames; the final video only lived until its upload
    await invoke("remove_files", { paths: files }).catch(() => {});
  }
}

/** Reserve one credit per video, then make it. Stops at the first reserve error and after 2 failed videos in a row. Returns a sentence when the videos ran out. */
export async function runBatch(game: GameRef, count: number, signal: AbortSignal, up: Update, stopAfterCurrent: () => boolean = () => false, force = false): Promise<string | undefined> {
  await invoke("mcp_connect");
  const dir = await invoke<string>("work_dir");
  let fails = 0, scanned = !scanAllowed();
  for (let i = 0; i < count && !signal.aborted && !stopAfterCurrent(); i++) {
    // Before reserving: a wrong Studio or a full disk must not cost a credit.
    const studio = pickStudio(textOf(await mcp("list_roblox_studios", {})), game, force).id;
    if (await invoke<number>("free_space_gb") < 5) throw new Error(DISK_FULL);
    let reserved: { videoId: string; isTrial: boolean };
    try { reserved = await call("/api/videos/reserve", { gameId: game.id, kind: "real" }); } catch (e) {
      if (outOfVideos(e)) return friendlyError(e);
      throw e;
    }
    const { videoId, isTrial } = reserved;
    up({ id: videoId, stage: "waiting", p: 0, trial: isTrial });
    if (!scanned) {
      scanned = true;
      up({ id: videoId, stage: "scanning", p: 0, trial: isTrial });
      // No AI, no luck, an odd game: the video is made without a highlight.
      await scanGame({ mcp: studioText(studio), api: (body) => call("/api/games/scan", { ...body, videoId }), gameId: game.id, game: game.name, onProgress: (p) => up({ id: videoId, stage: "scanning", p, trial: isTrial }) })
        .catch((e) => invoke("log_error", { msg: `scan: ${errText(e)}` }));
    }
    fails = (await runVideo(videoId, isTrial, signal, up, dir, studio, game.id)) ? 0 : fails + 1;
    if (fails >= 2) break; // two failures in a row stop the batch; free videos just run out (no_videos_left)
  }
}
