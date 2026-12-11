import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { resolveResource } from "@tauri-apps/api/path";
import music from "../../../assets/music/manifest.json";
import { planEdit } from "@bloxreel/editor/src/plan";
import { buildFfmpegArgs } from "@bloxreel/editor/src/args";
import type { ClipInfo } from "@bloxreel/editor/src/types";
import type { Recipe } from "@bloxreel/shared";
import { call, errText } from "./api";

export type Stage = "waiting" | "recording" | "editing" | "uploading" | "done" | "failed";
export type VideoState = { id: string; stage: Stage; p: number; error?: string; trial?: boolean };
type Update = (v: VideoState) => void;

type Clip = { id: string; path: string };
// Server Action (docs/desktop-api.md, agent/step).
type Action =
  | { kind: "walk_to" | "interact"; target: string }
  | { kind: "jump" | "stop" }
  | { kind: "camera"; style: "follow" | "orbit" | "closeup" }
  | { kind: "wait"; seconds: number };
type Poi = { id: number; kind: string; dist: number; name: string };
type DirState = { pos: [number, number, number]; poi: Poi[]; actions: string[] };

const MAX_STEPS = 60; // server cap per video
const SEG_S = 30; // recording is cut into segments of this length
const MAX_CLIPS = 12;
const STEP_GAP_MS = 2000; // the Director prints a state line every 2 s
const PREFIX = "[BLOXREEL]";
const uuid = () => crypto.randomUUID();
const wait = (ms: number, signal: AbortSignal) => new Promise<void>((res, rej) => {
  const t = setTimeout(res, ms);
  signal.addEventListener("abort", () => { clearTimeout(t); rej(new Error("cancelled")); }, { once: true });
});

const mcp = (tool: string, args: Record<string, unknown>) => invoke<unknown>("mcp_call", { tool, args });
const textOf = (result: unknown) => ((result as { content?: { text?: string }[] })?.content ?? []).map((c) => c.text ?? "").join("\n");

// verify: list_roblox_studios output format. Assumed JSON text containing "studio_id" / "id".
async function studioId(): Promise<string> {
  const id = /"(?:studio_id|studioId|id)"\s*:\s*"([^"]+)"/.exec(textOf(await mcp("list_roblox_studios", {})))?.[1];
  if (!id) throw new Error("could not find an open Studio");
  return id;
}

// verify: video_capture stop output. Assumed JSON with a video file path (any common extension).
const findVideo = (result: unknown) => /(?:[A-Za-z]:[\\/]|\/)[^\r\n"'<>|*?]+?\.(?:mp4|mov|webm|mkv)/i.exec(textOf(result).replace(/\\\\/g, "\\"))?.[0];

/** Reads the Director's print lines from the Studio output log (every line starts with [BLOXREEL]). */
function createReader() {
  const events = new Set<string>();
  let state: DirState | undefined, stateT = 0, done = false;
  return {
    async read(studio: string) {
      // verify: get_console_output line format; we take everything from the prefix on.
      for (const raw of textOf(await mcp("get_console_output", { studio_id: studio })).split("\n")) {
        const i = raw.indexOf(PREFIX);
        if (i < 0) continue;
        try {
          const j = JSON.parse(raw.slice(i + PREFIX.length)) as { type: string; t: number } & Partial<DirState>;
          if (j.type === "event") events.add(raw.slice(i));
          else if (j.type === "done") done = true;
          else if (j.type === "state" && j.t >= stateT) { state = j as unknown as DirState; stateT = j.t; }
        } catch { /* partial line */ }
      }
      return { state, stateT, moments: events.size, done };
    },
  };
}

/** Server Action -> Director command. camera has no Director equivalent, so every style becomes lookAround. */
function toDirector(a: Action, poi: Poi[]): { kind: string; target?: number; secs?: number } {
  const id = (name: string) => poi.find((p) => p.name === name)?.id;
  switch (a.kind) {
    case "walk_to": { const t = id(a.target); return t ? { kind: "goTo", target: t } : { kind: "wait", secs: 1 }; }
    case "interact": { const t = id(a.target); return t ? { kind: "interact", target: t } : { kind: "wait", secs: 1 }; }
    case "jump": return { kind: "jump" };
    case "camera": return { kind: "lookAround" };
    case "wait": return { kind: "wait", secs: Math.min(5, Math.max(0, a.seconds)) };
    case "stop": return { kind: "stop" };
  }
}

async function probeClip(path: string): Promise<ClipInfo> {
  const j = JSON.parse(await invoke<string>("ffprobe", { path })) as {
    format?: { duration?: string };
    streams?: { codec_type?: string; width?: number; height?: number; avg_frame_rate?: string }[];
  };
  const v = j.streams?.find((s) => s.codec_type === "video");
  const [a, b] = (v?.avg_frame_rate ?? "0/1").split("/").map(Number);
  return { path, durationS: Number(j.format?.duration ?? 0), width: v?.width ?? 0, height: v?.height ?? 0, fps: b ? a! / b : 0, hasAudio: !!j.streams?.some((s) => s.codec_type === "audio") };
}

async function runVideo(videoId: string, trial: boolean, signal: AbortSignal, up: Update, dir: string) {
  const set = (stage: Stage, p = 0, extra: Partial<VideoState> = {}) => up({ id: videoId, stage, p, trial, ...extra });
  const job = `render-${videoId}`;
  const stopJob = () => void invoke("ffmpeg_cancel", { job });
  signal.addEventListener("abort", stopJob, { once: true });
  let studio = "", playing = false, recording = false;
  const clips: Clip[] = [];
  const stopRecording = async () => {
    if (!recording) return;
    recording = false;
    const path = findVideo(await mcp("video_capture", { is_start: false, datamodel_type: "Client", studio_id: studio }));
    if (path) clips.push({ id: uuid(), path });
  };
  const startRecording = async () => {
    await mcp("video_capture", { is_start: true, datamodel_type: "Client", studio_id: studio });
    recording = true;
  };
  try {
    // 1. Play, run the Director, and let the server steer it step by step. Rust builds and hash-checks all Luau.
    set("recording");
    studio = await studioId();
    await mcp("start_stop_play", { is_start: true, studio_id: studio });
    playing = true;
    await wait(5000, signal); // verify: how long Studio needs to enter Play before execute_luau on Server works
    await invoke("director_run", { studioId: studio, kind: "start", params: { maxSeconds: 150, seed: Math.floor(Math.random() * 1e9) } });
    await startRecording();
    let segStart = Date.now(), seq = 0;
    const reader = createReader();
    for (let i = 0; i < MAX_STEPS; i++) {
      await wait(STEP_GAP_MS, signal);
      if (Date.now() - segStart > SEG_S * 1000 && clips.length < MAX_CLIPS - 1) {
        await stopRecording();
        await startRecording();
        segStart = Date.now();
      }
      const d = await reader.read(studio);
      if (d.done) break;
      if (!d.state) continue;
      const state = {
        position: d.state.pos,
        nearby: d.state.poi.slice(0, 40).map((p) => ({ name: p.name.slice(0, 80), kind: p.kind.slice(0, 80), distance: p.dist })),
        lastActions: d.state.actions.slice(-10).map((a) => a.slice(0, 80)),
        moments: d.moments,
        elapsedS: d.stateT,
      };
      const { result } = await call<{ result: Action }>("/api/agent/step", { videoId, state });
      await invoke("director_run", { studioId: studio, kind: "next", params: { seq: ++seq, ...toDirector(result, d.state.poi) } });
      if (result.kind === "stop") break;
      if (result.kind === "wait") await wait(result.seconds * 1000, signal);
      set("recording", (i + 1) / MAX_STEPS);
    }
    await stopRecording();
    if (!clips.length) throw new Error("no clips were recorded");

    // 2. Raw clips go up first; their ids are the recipe's clipIds. last=true on a trial clip makes the server render.
    const infos: Record<string, ClipInfo> = {};
    for (const c of clips) infos[c.id] = await probeClip(c.path);
    const un0 = await listen<{ video: string; p: number }>("upload-progress", (e) => e.payload.video === videoId && set("uploading", e.payload.p));
    try {
      for (const [i, c] of clips.entries()) {
        set("uploading");
        await invoke("upload_video", {
          videoId, kind: "clip", path: c.path,
          clip: { id: c.id, startS: 0, endS: infos[c.id]!.durationS, last: trial && i === clips.length - 1 },
        });
      }
    } finally {
      un0();
    }

    // 3. Server picks the shots.
    const r = await call<{ recipe: Recipe; isTrial: boolean }>("/api/videos/recipe", { videoId });
    if (r.isTrial) return set("done", 1); // the clean master is rendered on the server and never exists on this PC

    // 4. Paid video: local edit (packages/editor: planEdit + buildFfmpegArgs, ffmpeg sidecar in Rust).
    set("editing");
    // Font, pop SFX and music ship as app resources (repo assets/, copied by scripts/sync-resources.mjs).
    // trackId is an exact manifest id, a vibe name, or anything else ("auto"): random track from that vibe / from all.
    const id = r.recipe.music.trackId;
    const pool = music.filter((t) => t.trackId === id).length ? music.filter((t) => t.trackId === id)
      : music.filter((t) => t.vibe === id).length ? music.filter((t) => t.vibe === id) : music;
    const track = pool[Math.floor(Math.random() * pool.length)];
    const assets = {
      fontPath: await resolveResource("assets/fonts/font.ttf"),
      musicPath: track ? await resolveResource(`assets/music/${track.trackId}.mp3`) : undefined,
      sfxPopPath: await resolveResource("assets/sfx/pop.wav"),
    };
    const plan = planEdit(r.recipe, Object.fromEntries(clips.map((c) => [c.id, infos[c.id]!])), assets, { endCard: true });
    const out = `${dir}/${videoId}-final.mp4`;
    const un = await listen<{ job: string; p: number }>("ffmpeg-progress", (e) => e.payload.job === job && set("editing", e.payload.p));
    try {
      await invoke("ffmpeg_run", { job, args: buildFfmpegArgs(plan, out, "master"), totalS: plan.totalS });
    } finally {
      un();
    }

    // 5. Resumable upload of the finished video.
    set("uploading");
    const un2 = await listen<{ video: string; p: number }>("upload-progress", (e) => e.payload.video === videoId && set("uploading", e.payload.p));
    try {
      await invoke("upload_video", { videoId, kind: "final", path: out, clip: null });
    } finally {
      un2();
    }
    set("done", 1);
  } catch (e) {
    set("failed", 0, { error: errText(e) });
    // Gives the credit back. Not-refundable states return 409; cleanup refunds stale reservations after 3 h.
    await call("/api/videos/refund", { videoId }).catch(() => {});
  } finally {
    signal.removeEventListener("abort", stopJob);
    // Best effort: never leave Studio recording or playing, and stop the Director.
    if (studio) {
      await stopRecording().catch(() => {});
      if (playing) {
        await invoke("director_run", { studioId: studio, kind: "next", params: { seq: 999999, kind: "stop" } }).catch(() => {});
        await mcp("start_stop_play", { is_start: false, studio_id: studio }).catch(() => {});
      }
    }
  }
}

/** Reserve one credit per video, then make it. Stops at the first reserve error (no credits, paused, blocked). */
export async function runBatch(gameId: string, count: number, signal: AbortSignal, up: Update, stopAfterCurrent: () => boolean = () => false) {
  await invoke("mcp_connect");
  const dir = await invoke<string>("work_dir");
  for (let i = 0; i < count && !signal.aborted && !stopAfterCurrent(); i++) {
    const { videoId, isTrial } = await call<{ videoId: string; isTrial: boolean }>("/api/videos/reserve", { gameId, kind: "real" });
    up({ id: videoId, stage: "waiting", p: 0, trial: isTrial });
    await runVideo(videoId, isTrial, signal, up, dir);
    if (isTrial) break; // one free video per user
  }
}
