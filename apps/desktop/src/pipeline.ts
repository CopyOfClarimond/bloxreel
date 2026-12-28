import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { resolveResource } from "@tauri-apps/api/path";
import music from "../../../assets/music/manifest.json";
import { planEdit } from "@bloxreel/editor/src/plan";
import { fitTalk } from "@bloxreel/editor/src/talk";
import { buildFfmpegArgs } from "@bloxreel/editor/src/args";
import type { ClipInfo } from "@bloxreel/editor/src/types";
import { parseRecipe, type Recipe } from "@bloxreel/shared";
import { buildMoments } from "@bloxreel/director/src/moments";
import { call, errText } from "./api";
import { filming, mcp, probeClip, recAt, studioText, textOf, uuid, wait } from "./film";
import { isBlind } from "./frames";
import { planStories, scanAllowed, scanGame } from "./highlights";
import { BLIND, DISK_FULL, fitRecipeBody, friendlyError, isBlocked, outOfVideos, pickStudio, rawError, recipeFacts, REVISE_FIRST, reviseFirst, type GameRef } from "./studio";

export type Stage = "waiting" | "scanning" | "recording" | "editing" | "uploading" | "done" | "failed";
export type VideoState = { id: string; stage: Stage; p: number; error?: string; trial?: boolean; previewUrl?: string; note?: string };
type Update = (v: VideoState) => void;

const PREVIEW_WAIT_MS = 15 * 60 * 1000;
const GROUP = 7; // videos cut from one recording (FORMATS.md §1.1)
const PLANNED_GROUP = 3; // with stories: 7 do not fit in one 900 s session
const NET_WAITS_S = [2, 5, 10, 20, 30, 60, 60, 60, 60, 60]; // over 6 minutes without internet

/** Splits one recording's moments over the group's videos: no moment twice, each star's protected spans go to the video it was filmed for, the rest by score to whoever has fewest. A video with a filmed story takes at most 3 of the rest. Each part in time order. */
export function splitMoments<T extends { score: number; t: number; span?: number }>(cuts: T[], g: number, max = 12, spanVideo: (span: number) => number = () => 0, story: (video: number) => boolean = () => false): T[][] {
  const parts: T[][] = Array.from({ length: g }, () => []);
  for (const c of cuts) if (c.span !== undefined) parts[Math.min(g - 1, spanVideo(c.span))]!.push(c);
  const room = parts.map((p, k) => (story(k) ? Math.min(max, p.length + 3) : max));
  for (const c of cuts.filter((c) => c.span === undefined).sort((x, y) => y.score - x.score || x.t - y.t)) {
    let best = -1;
    parts.forEach((p, k) => { if (p.length < room[k]! && (best < 0 || p.length < parts[best]!.length)) best = k; });
    if (best >= 0) parts[best]!.push(c);
  }
  return parts.map((p, k) => (story(k) && p.length > max ? carriers(p, max) : p).sort((x, y) => x.t - y.t));
}

/** Only `max` clips carry pictures to the writer: the result shot, then the first and the last clip of every shot, then the rest. */
function carriers<T extends { span?: number }>(p: T[], max: number): T[] {
  const result = Math.max(...p.map((c) => c.span!));
  const rank = (c: T) => {
    if (c.span === result) return 0;
    const shot = p.filter((x) => x.span === c.span);
    return c === shot[0] ? 1 : c === shot.at(-1) ? 2 : 3;
  };
  return [...p].sort((x, y) => rank(x) - rank(y)).slice(0, max);
}

/** The promise, or "Cancelled." at once: a Rust command or a server call cannot be stopped from here. */
const orAbort = <T>(signal: AbortSignal, run: () => Promise<T>) => new Promise<T>((res, rej) => {
  const cancel = () => rej(new Error("Cancelled."));
  if (signal.aborted) return cancel();
  signal.addEventListener("abort", cancel, { once: true });
  run().then(res, rej).finally(() => signal.removeEventListener("abort", cancel));
});

/** As the reason of a stop: the app closes, so a finished video being uploaded stays for the next start. */
export const QUIT = Object.assign(new Error("Cancelled."), { name: "AbortError" });

/** Stop button, sign out, quit: waits until Studio is stopped and the credits are back, but not forever. */
export async function stopBatch(abort: AbortController | undefined, batch: Promise<unknown> | undefined, why?: unknown) {
  abort?.abort(why);
  await Promise.race([batch?.catch(() => {}), new Promise((r) => setTimeout(r, 15_000))]);
}

/** Shown while resumeUploads works; the Make buttons wait for it. */
export const FINISHING = "Finishing your last upload";

/** After a crash: a finished video whose upload had started is sent to the end (upload.rs keeps the sent parts). */
export async function resumeUploads(say: (line?: string) => void = () => {}) {
  const pending = await invoke<{ videoId: string; path: string }[]>("pending_uploads");
  if (!pending.length) return;
  say(FINISHING);
  let sent = 0;
  for (const u of pending) {
    try {
      await invoke("upload_video", { videoId: u.videoId, kind: "final", path: u.path, clip: null });
      await invoke("remove_files", { paths: [u.path] });
      sent++;
    } catch (e) {
      errText(e);
    }
  }
  say(sent === pending.length ? "Your last video is uploaded" : undefined);
}

/** Frames spread over the whole recording, not one: a dark cutscene is no reason to stop. A frame that cannot be read says nothing. */
async function drawsNothing(recs: { path: string; startT: number; durS: number }[]) {
  if (!recs.length) return false;
  const from = recs[0]!.startT, to = recs.at(-1)!.startT + recs.at(-1)!.durS;
  const frames: number[][] = [];
  for (let i = 0; i < 8; i++) {
    const t = from + ((i + 0.5) / 8) * (to - from), r = recAt(recs, t)!;
    const px = await invoke<number[]>("gray_frame", { path: r.path, atS: Math.max(0, Math.min(t - r.startT, r.durS - 0.2)) }).catch(() => undefined);
    if (px?.length) frames.push(px);
  }
  return isBlind(frames);
}

/** One Play session for all videos of the group, then one edit per video. One boolean per video, same order. */
async function runGroup(vids: { videoId: string; isTrial: boolean }[], signal: AbortSignal, up: Update, dir: string, studio: string, gameId: string, stopAfterCurrent: () => boolean, halt: { why?: string }): Promise<boolean[]> {
  const jobs = new Set<string>();
  const stopJobs = () => jobs.forEach((job) => void invoke("ffmpeg_cancel", { job }));
  signal.addEventListener("abort", stopJobs, { once: true });
  const ff = async (args: string[], totalS: number, job = `ff-${uuid()}`) => {
    signal.throwIfAborted(); // a job started after Cancel would run to its end
    jobs.add(job);
    // A cancelled job is killed, and ffmpeg's own error must not be what the user reads.
    try { await invoke("ffmpeg_run", { job, args, totalS }); } catch (e) { signal.throwIfAborted(); throw e; } finally { jobs.delete(job); }
  };
  const files: string[] = []; // everything this group wrote; removed at the end
  const refunded = new Set<string>();
  const sending = new Set<string>(); // finished videos whose upload has started
  const results = vids.map(() => true);
  const { film, stop } = filming({ videoIds: vids.map((v) => v.videoId), studio, gameId, signal, files,
    onProgress: (p) => vids.forEach((v) => up({ id: v.videoId, stage: "recording", p, trial: v.isTrial })) });
  const fail = async (v: { videoId: string; isTrial: boolean }, e: unknown) => {
    if (signal.reason === QUIT && sending.has(v.videoId)) {
      // No refund, and the render and its upload state stay: resumeUploads sends the rest at the next start.
      for (let i = files.length; i--;) if (files[i]!.endsWith(`${v.videoId}-final.mp4`) || files[i]!.endsWith(`${v.videoId}-final.json`)) files.splice(i, 1);
      return;
    }
    const error = errText(e);
    // A blocked ffmpeg or a full disk would fail every other video the same way.
    if (error === DISK_FULL || error === BLIND || isBlocked(error)) halt.why ??= error;
    up({ id: v.videoId, stage: "failed", p: 0, trial: v.isTrial, error });
    // Gives the credit back (once). Not-refundable states return 409; cleanup refunds stale reservations after 3 h.
    if (!refunded.has(v.videoId)) { refunded.add(v.videoId); await call("/api/videos/refund", { videoId: v.videoId }).catch(() => {}); }
  };

  try {
    for (const v of vids) up({ id: v.videoId, stage: "recording", p: 0, trial: v.isTrial });
    // 1-2. Play the game and record it (film.ts).
    let rec: Awaited<ReturnType<typeof film>>;
    try { rec = await film(); } catch (e) {
      for (const v of vids) await fail(v, e);
      return vids.map(() => false);
    }
    const { recs, infos, final, spans, stories, planned, facts: stats } = rec;
    await stop(); // Studio must not keep playing during the long edits
    // A minimized Studio draws no world. Looked at before anything is written about the pictures.
    if (await drawsNothing(recs)) {
      for (const v of vids) await fail(v, new Error(BLIND));
      return vids.map(() => false);
    }

    // 3. Moments of the whole recording, split over the videos.
    const cuts = buildMoments(final.events, recs.map(({ id, startT, durS }) => ({ id, startT, durS })), { max: 12 * vids.length, min: 12 * vids.length, shots: final.shots, spans });
    const parts = splitMoments(cuts, vids.length, 12, (k) => spans[k]!.video, (k) => !!stories[k]);

    video: for (const [i, v] of vids.entries()) {
      const { videoId, isTrial: trial } = v;
      const set = (stage: Stage, p = 0, extra: Partial<VideoState> = {}) => up({ id: videoId, stage, p, trial, ...extra });
      if (halt.why) {
        results[i] = false;
        await fail(v, new Error(halt.why));
        continue;
      }
      // "Cancel after this video": the rest of the group is not made, their credits come back.
      if (i > 0 && stopAfterCurrent()) {
        results[i] = false;
        await fail(v, new Error("Cancelled."));
        continue;
      }
      // After a lost connection the same call is made again.
      const online = async <T>(run: () => Promise<T>, stage: Stage, p: () => number = () => 0) => {
        for (let n = 0; ; n++) {
          try { return await run(); } catch (e) {
            if (n >= NET_WAITS_S.length || !/^(network|http 5)/.test(rawError(e))) throw e;
            set(stage, p(), { note: "Waiting for the internet..." });
            await wait(NET_WAITS_S[n]! * 1000, signal);
          }
        }
      };
      // After a lost connection the same call sends only the missing parts (upload.rs).
      const upload = async (args: { kind: "clip"; path: string; clip: { id: string } & Record<string, unknown> } | { kind: "final"; path: string; clip: null }) => {
        files.push(`${dir}/uploads/${videoId}-${args.clip?.id ?? "final"}.json`);
        let p = 0;
        set("uploading");
        const un = await listen<{ video: string; p: number }>("upload-progress", (e) => { if (e.payload.video === videoId) set("uploading", p = e.payload.p); });
        try {
          return await online(() => orAbort(signal, () => {
            // Only once Rust has it: a quit before that keeps nothing to resume, so it is refunded.
            if (args.kind === "final") sending.add(videoId);
            return invoke("upload_video", { videoId, ...args });
          }), "uploading", () => p);
        } finally {
          un();
        }
      };
      try {
        signal.throwIfAborted();
      if (planned && !stories[i]) throw new Error("We could not film a good story this time. Your video credit is back, so please try again.");
      // 3. Moments -> small files + 3 frames each.
      const cuts = parts[i]!;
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
      for (const s of small) signal.throwIfAborted(), await upload({ kind: "clip", path: s.path, clip: { id: s.id, startS: 0, endS: s.durS, signals: s.cut.signals, score: s.cut.score, note: s.cut.note } });

      // 5. The server writes the story from the frames + facts (can take minutes).
      set("editing");
      const frames = await Promise.all(small.map(async (s) => ({ momentId: s.id, score: s.cut.score, jpegs: await invoke<string[]>("read_jpegs", { paths: s.frames }) })));
      const facts = recipeFacts(stats, recs.reduce((a, r) => a + r.durS, 0));
      // The server answers a second call with the saved recipe.
      const body = fitRecipeBody(videoId, frames, facts, undefined, stories[i]);
      const r = await online(() => orAbort(signal, () => call<{ recipe: Recipe; isTrial: boolean; /** The recorded talk (mp3, base64), or files on this computer from the test kit's own server. */ voice?: string | { path: string; durS: number }[] }>("/api/videos/recipe", body)), "editing");
      signal.throwIfAborted();

      if (r.isTrial) {
        // The server renders the preview. Poll until it is ready.
        const end = Date.now() + PREVIEW_WAIT_MS;
        while (Date.now() < end) {
          try { await wait(5000, signal); } catch { set("done", 1, { note: "Still rendering. We'll show it on your dashboard." }); continue video; }
          const s = await call<{ status: string; error?: string; previewUrl?: string }>("/api/videos/status", { videoId }).catch(() => undefined);
          if (!s) continue;
          if (s.status === "ready" && s.previewUrl) { set("done", 1, { previewUrl: s.previewUrl }); continue video; }
          if (s.status === "refunded") refunded.add(videoId);
          if (s.status === "failed" || s.status === "refunded") throw new Error(s.error || "We could not make this video.");
        }
        set("done", 1, { note: "Still rendering. We'll show it on your dashboard." });
        continue video;
      }

      // 6. Paid video: local edit from the small clips (packages/editor: planEdit + buildFfmpegArgs).
      // Font, SFX and music ship as app resources (repo assets/, copied by scripts/sync-resources.mjs).
      // trackId is an exact manifest id, a vibe name, or anything else ("auto"): random track from that vibe / from all.
      const id = r.recipe.music.trackId;
      const pool = music.filter((t) => t.trackId === id).length ? music.filter((t) => t.trackId === id)
        : music.filter((t) => t.vibe === id).length ? music.filter((t) => t.vibe === id) : music;
      const track = pool[Math.floor(Math.random() * pool.length)];
      const sources = Object.fromEntries(small.map((s) => [s.id, infos[s.id]!]));
      // Checked here too: whatever a server sends, no text of it may reach ffmpeg as a command or a file name.
      let recipe = parseRecipe(r.recipe), voice = Array.isArray(r.voice) && (await invoke<{ testMode: boolean }>("config")).testMode ? r.voice : undefined;
      if (voice?.length && recipe.style === "talk") recipe = fitTalk(recipe, sources, voice);
      if (typeof r.voice === "string" && recipe.spoken) {
        const path = await invoke<string>("save_voice", { id: videoId, bytes: Array.from(atob(r.voice), (c) => c.charCodeAt(0)) });
        files.push(path);
        voice = recipe.spoken.map((l) => ({ path, ...l }));
        recipe = fitTalk(recipe, sources, voice); // the cuts land on the words
      }
      const assets = {
        fontPath: "font.ttf", // bare: ffmpeg_run starts ffmpeg in the fonts folder
        musicPath: track && !r.recipe.style ? await resolveResource(`assets/music/${track.trackId}.mp3`) : undefined,
        sfxDir: await resolveResource("assets/sfx"),
        ...(r.recipe.style ? { captionFontPath: "caption.ttf", comicFontPath: "comic.ttf", talkDir: await resolveResource("assets/talk"), emojiDir: await resolveResource("assets/emoji"), bubbleDir: await resolveResource("assets/bubble"), voice } : {}),
      };
      const plan = planEdit(recipe, sources, assets, {});
      const out = `${dir}/${videoId}-final.mp4`;
      files.push(out);
      const job = `render-${videoId}`;
      const un = await listen<{ job: string; p: number }>("ffmpeg-progress", (e) => e.payload.job === job && set("editing", e.payload.p));
      try {
        await ff(buildFfmpegArgs(plan, out, "master"), plan.totalS, job);
      } finally {
        un();
      }

      // 7. Resumable upload of the finished video.
      signal.throwIfAborted();
      await upload({ kind: "final", path: out, clip: null });
      set("done", 1);
        results[i] = true;
      } catch (e) {
        results[i] = false;
        await fail(v, e);
      }
    }
    return results;
  } finally {
    signal.removeEventListener("abort", stopJobs);
    await stop(); // never leave Studio recording or playing
    // raw + small files and frames; the final videos only lived until their upload
    // A test build keeps the clips of a failed video, to see what went wrong.
    if (import.meta.env.MODE !== "development" || results.every((r) => r)) await invoke("remove_files", { paths: files }).catch(() => {});
  }
}

/** Reserve one credit per video, then make them in groups from one recording each (up to 7, with stories 3). Stops at the first reserve error and after 2 groups in a row with no video. Returns a sentence when the videos ran out. */
export async function runBatch(game: GameRef, count: number, signal: AbortSignal, up: Update, stopAfterCurrent: () => boolean = () => false, force = false): Promise<string | undefined> {
  await invoke("mcp_connect");
  const dir = await invoke<string>("work_dir");
  let fails = 0, scanned = false, done = 0;
  const halt: { why?: string } = {};
  let chosen = game.studioId; // the Studio filmed first stays the only one
  await invoke("keep_awake", { on: true }).catch(() => {}); // a sleeping PC would stop a long batch
  try {
    while (done < count && !signal.aborted && !stopAfterCurrent()) {
      // Before reserving: a wrong Studio or a full disk must not cost a credit.
      const studio = pickStudio(textOf(await mcp("list_roblox_studios", {})), { ...game, studioId: chosen }, force).id;
      chosen = studio;
      if (await invoke<number>("free_space_gb") < 5) throw new Error(DISK_FULL);
      await invoke("ffmpeg_check"); // a blocked video cutter must not cost a credit either
      const g = Math.min(scanAllowed() ? PLANNED_GROUP : GROUP, count - done);
      const vids: { videoId: string; isTrial: boolean }[] = [];
      let last = false, revise = false;
      while (vids.length < g) {
        try {
          const r = await call<{ videoId: string; isTrial: boolean }>("/api/videos/reserve", { gameId: game.id, kind: "real" });
          vids.push(r);
          up({ id: r.videoId, stage: "waiting", p: 0, trial: r.isTrial });
          if (r.isTrial) break; // one free video at a time: the server takes a second reservation to mean the first one died
        } catch (e) {
          if (outOfVideos(e)) {
            if (!vids.length) return friendlyError(e);
            last = true; revise = reviseFirst(e); break;
          }
          for (const v of vids) await call("/api/videos/refund", { videoId: v.videoId }).catch(() => {});
          throw e;
        }
      }
      if (scanAllowed()) {
        const { videoId, isTrial } = vids[0]!;
        const scan = { mcp: studioText(studio), api: (body: Record<string, unknown>) => call("/api/games/scan", { ...body, videoId }), gameId: game.id, game: game.name };
        // No AI, no luck, an odd game: the video is made without a highlight or a story.
        // Cancel does not wait for the scan: runGroup then stops at once and gives the credits back.
        const quietly = (what: string, run: () => Promise<unknown>) => orAbort(signal, run).catch((e) => invoke("log_error", { msg: `${what}: ${errText(e)}` }));
        up({ id: videoId, stage: "scanning", p: 0, trial: isTrial });
        if (!scanned) {
          scanned = true;
          await quietly("scan", () => scanGame({ ...scan, free: isTrial, onProgress: (p) => up({ id: videoId, stage: "scanning", p, trial: isTrial }) }));
        }
        await quietly("plan", () => planStories({ ...scan, need: vids.length + 2 }));
      }
      const ok = await runGroup(vids, signal, up, dir, studio, game.id, stopAfterCurrent, halt);
      if (halt.why) break;
      done += vids.length;
      fails = ok.some(Boolean) ? 0 : fails + 1;
      if (fails >= 2) break; // two groups without a video stop the batch; free videos just run out (no_videos_left)
      if (last) return revise && ok.some(Boolean) ? REVISE_FIRST : undefined;
    }
  } finally {
    await invoke("keep_awake", { on: false }).catch(() => {});
  }
}
