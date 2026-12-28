// The filming of one video: Play, the Director, capture segments and the highlight.
import { invoke } from "@tauri-apps/api/core";
import type { ClipInfo } from "@bloxreel/editor/src/types";
import type { FilmedPlan, HValue, PlannedShot } from "@bloxreel/shared";
import { call, errText } from "./api";
import { leaveGameView, consoleErrors, loadCache, normalLabel, pickStars, playHighlight, repair, runSteps, saveCache, scanAllowed, shotWorked, spanLabel, StepError, fromParts, storyState, type Io, type Played } from "./highlights";
import { createReader, DISK_FULL, NO_CHARACTER, stepState, type DirState } from "./studio";

// Server Action (docs/desktop-api.md, agent/step).
type Action =
  | { kind: "walk_to" | "interact"; target: string }
  | { kind: "press"; target: string }
  | { kind: "jump" | "stop" | "tool" }
  | { kind: "camera"; style: "follow" | "orbit" | "closeup" | "wide" }
  | { kind: "wait"; seconds: number };
type Rec = { id: string; path: string; startT: number; durS: number };
/** The recording that runs at this second, or the closest one: between two recordings of a long take nothing is filmed. */
export function recAt<R extends Pick<Rec, "startT" | "durS">>(recs: R[], t: number): R | undefined {
  const off = (r: R) => Math.max(r.startT - t, t - r.startT - r.durS, 0);
  return recs.reduce<R | undefined>((a, b) => (a && off(a) <= off(b) ? a : b), undefined);
}
/** A long take is filmed in several recordings: one span per recording, without rests under 2 s (buildMoments drops those). */
export function splitSpan<S extends { t0: number; t1: number }>(recs: Pick<Rec, "startT" | "durS">[], s: S): S[] {
  const parts = recs.map((r) => ({ ...s, t0: Math.max(s.t0, r.startT), t1: Math.min(s.t1, r.startT + r.durS) })).filter((p) => p.t1 - p.t0 >= 2);
  return parts.length ? parts : [s];
}

const MAX_S = 150; // longest recording
const PER_VIDEO_S = 45, GROUP_BASE_S = 60, MAX_GROUP_S = 420;
const MAX_PLAN_S = 900; // planned stories: setups and repairs take time
const PLAN_START_S = 20; // free play first: many games hide things until a new player did their first step
const HOLD_RENEW_MS = 40_000;
/** Where in a shot it is looked at: a thrown thing is often gone after half of it. */
const LOOK_AT = [0.12, 0.25, 0.38, 0.5, 0.62, 0.74, 0.86, 0.96];
const LONG_TAKE_S = 12; // from here a shot is a whole process
const SEG_S = 30; // one capture segment: Studio ends every recording here by itself
const SEG_SWAP_S = 25; // a long take gets a new recording from here, before Studio cuts it off
const EARLY_S = 75; // may stop here once there are enough strong moments
const ASK_GAP_S = 4;
const HIGHLIGHT_AT_S = 16; // the Director shows the place first, then the highlight starts
const POLL_MS = 350; // a button press waits for this, so it sets the pace of the play
const CAP_LAG_S = 0.14; // the first frame is this much later than the answer to "start" (measured on 40 camera cuts, 2026-12-16)
const STUDIO_CLOSED = "Studio was closed or the play test was stopped. Open your game and try again.";
export const uuid = () => crypto.randomUUID();
export const wait = (ms: number, signal: AbortSignal) => new Promise<void>((res, rej) => {
  if (signal.aborted) return rej(new Error("Cancelled."));
  const done = () => { clearTimeout(t); rej(new Error("Cancelled.")); };
  const t = setTimeout(() => { signal.removeEventListener("abort", done); res(); }, ms);
  signal.addEventListener("abort", done, { once: true });
});

export const mcp = (tool: string, args: Record<string, unknown>) => invoke<unknown>("mcp_call", { tool, args });
export const textOf = (result: unknown) => ((result as { content?: { text?: string }[] })?.content ?? []).map((c) => c.text ?? "").join("\n");

// video_capture stop returns JSON {status, recording_id, artifacts: {video, manifest, frame_times}} (checked 2026-12-14).
// Regex is the fallback if the shape changes.
const findVideo = (result: unknown) => {
  const text = textOf(result);
  try {
    const v = (JSON.parse(text) as { artifacts?: { video?: string } }).artifacts?.video;
    if (v) return v;
  } catch { /* not JSON */ }
  return /(?:[A-Za-z]:[\\/]|\/)[^\r\n"'<>|*?]+?\.(?:mp4|mov|webm|mkv)/i.exec(text.replace(/\\\\/g, "\\"))?.[0];
};

/** Server Action -> Director command. Null = nothing to send (unknown target). */
function toDirector(a: Action, s: DirState): { kind: string; target?: number; secs?: number; style?: string } | null {
  // The server got cut names (stepState), so it answers with cut names.
  const poi = (name: string) => s.poi.find((p) => p.name.slice(0, 80) === name)?.id;
  switch (a.kind) {
    case "walk_to": { const t = poi(a.target); return t ? { kind: "goTo", target: t } : null; }
    case "interact": { const t = poi(a.target); return t ? { kind: "interact", target: t } : null; }
    case "press": { const b = s.btn.find((x) => x.text.slice(0, 60).toLowerCase() === a.target.toLowerCase()); return b ? { kind: "press", target: b.i } : null; }
    case "tool": return { kind: "tool" };
    case "jump": return { kind: "jump" };
    case "camera": return { kind: "camera", style: a.style };
    case "wait": return { kind: "wait", secs: Math.min(5, Math.max(0, a.seconds)) };
    case "stop": return { kind: "stop" };
  }
}

export async function probeClip(path: string): Promise<ClipInfo> {
  // Studio may still be finishing the file right after stop (seen on Mac): retry for ~8 s, then show ffprobe's real error.
  let raw = "";
  for (let i = 0; ; i++) {
    try { raw = await invoke<string>("ffprobe", { path }); break; } catch (e) {
      if (i >= 7) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  const j = JSON.parse(raw) as {
    format?: { duration?: string };
    streams?: { codec_type?: string; width?: number; height?: number; avg_frame_rate?: string; duration?: string }[];
  };
  const v = j.streams?.find((s) => s.codec_type === "video");
  const [a, b] = (v?.avg_frame_rate ?? "0/1").split("/").map(Number);
  // The length of the picture, not of the sound: Studio can stop drawing before it stops recording.
  return { path, durationS: Number(v?.duration ?? j.format?.duration ?? 0), width: v?.width ?? 0, height: v?.height ?? 0, fps: b ? a! / b : 0, hasAudio: !!j.streams?.some((s) => s.codec_type === "audio") };
}

export const studioText = (studio: string) => async (tool: string, args: Record<string, unknown>) => textOf(await mcp(tool, { datamodel_type: "Edit", ...args, studio_id: studio })); // Edit: during play the client has no server scripts

/** files: every file written is added here, also when the filming fails. stop() leaves Studio neither recording nor playing. */
export function filming({ videoIds, studio, gameId, signal, files, onProgress }: { videoIds: string[]; studio: string; gameId: string; signal: AbortSignal; files: string[]; onProgress: (p: number) => void }) {
  const g = videoIds.length;
  const cache = scanAllowed() ? loadCache(gameId) : null;
  const planned = !!cache?.plans.length;
  // one session for the whole group: about 45 s of play per video (FORMATS.md §1.1)
  const maxS = planned ? MAX_PLAN_S : g === 1 ? MAX_S : Math.min(MAX_GROUP_S, GROUP_BASE_S + PER_VIDEO_S * g);
  const run = 1 + Math.floor(Math.random() * 2147483646);
  let playing = false, recording = false, seq = 0, startedAt = 0, capStart = 0;
  const dirT = () => (performance.now() - startedAt) / 1000;
  const recs: Rec[] = [];
  const infos: Record<string, ClipInfo> = {};

  const send = (params: Record<string, unknown>) => invoke("director_run", { studioId: studio, kind: "next", params: { seq: ++seq, ...params } });
  // Windows: a minimized Studio draws no 3D world, so it is put back first (without taking the focus).
  const unminimize = () => invoke("studio_restore").catch(() => {});
  const startCap = async () => {
    await unminimize();
    try { await mcp("video_capture", { is_start: true, datamodel_type: "Client", studio_id: studio }); } catch (e) {
      throw /NoSpace/i.test(String(e)) ? new Error(DISK_FULL) : e;
    }
    recording = true; capStart = dirT() + CAP_LAG_S;
  };
  // Studio deletes the previous recording when a new capture starts, so copy it into the work folder first.
  const stopCap = async () => {
    if (!recording) return;
    recording = false;
    let r: unknown;
    try { r = await mcp("video_capture", { is_start: false, datamodel_type: "Client", studio_id: studio }); } catch (e) {
      throw /NoSpace/i.test(String(e)) ? new Error(DISK_FULL) : e;
    }
    const src = findVideo(r);
    if (!src) return;
    const probe = await probeClip(src);
    const id = uuid();
    const path = await invoke<string>("import_clip", { id, src });
    files.push(path);
    infos[id] = { ...probe, path };
    recs.push({ id, path, startT: capStart, durS: probe.durationS });
  };
  const stopStudio = async () => {
    if (recording) { recording = false; await mcp("video_capture", { is_start: false, datamodel_type: "Client", studio_id: studio }).catch(() => {}); }
    if (playing) {
      playing = false;
      await invoke("director_run", { studioId: studio, kind: "next", params: { seq: 999999, kind: "stop" } }).catch(() => {});
      await mcp("start_stop_play", { is_start: false, studio_id: studio }).catch(() => {});
    }
  };

  const filmGame = async () => {
    signal.throwIfAborted();
    await unminimize();
    // 1. Play, wait for the client, start the Director. Rust builds and hash-checks all Luau.
    await mcp("start_stop_play", { is_start: true, studio_id: studio });
    playing = true;
    const t0 = performance.now();
    for (;;) {
      await wait(1000, signal);
      if (textOf(await mcp("get_studio_state", { studio_id: studio })).includes("Client")) break;
      if (performance.now() - t0 > 90_000) throw new Error("Studio took too long to start the play test. Try again.");
    }
    await invoke("director_run", { studioId: studio, kind: "start", params: { maxSeconds: maxS, seed: Math.floor(Math.random() * 1e9), run } });
    startedAt = performance.now();
    const reader = createReader(run);
    let lastAsk = -Infinity, ai = true, inflight = false, aiPlan = "";

    const poll = async () => {
      const d = reader.feed(textOf(await mcp("get_console_output", { studio_id: studio })));
      for (const p of d.presses) {
        // A failed press never fails the video; the Director is still told so it does not wait for an answer.
        await invoke("studio_press", { studioId: studio, x: p.x, y: p.y }).catch((e) => void invoke("log_error", { msg: `press: ${e}` }));
        await send({ kind: "pressed", target: p.id }).catch(() => {});
      }
      return d;
    };

    // Wait for a spawned character (big games load slowly).
    const w0 = performance.now();
    for (;;) {
      await wait(POLL_MS, signal);
      const d = await poll();
      if (d.state?.ready) break;
      if (d.done || performance.now() - w0 > 75_000) throw new Error(NO_CHARACTER);
    }

    // 2. Record in segments, import each right after it stops, steer with the server's AI meanwhile.
    await startCap();
    const ask = async (s: DirState, t: number) => {
      try {
        const { result, plan: np } = await call<{ result: Action | null; plan?: string }>("/api/agent/step", {
            // each video pays for its own slice of the session, so the per-video step and $ caps still hold
            videoId: videoIds[Math.min(g - 1, Math.floor(t / (maxS / g)))], plan: aiPlan || undefined,
            state: stepState(s, reader.facts(), reader.feed("").events.length),
        });
        if (typeof np === "string") aiPlan = np.slice(0, 300);
        const cmd = result ? toDirector(result, s) : null;
        if (!result) { ai = false; return; }
        if (cmd) await send(cmd);
      } catch { ai = false; } // any error: the Director plays by itself, the video goes on
    };
    // The star of this video (highlights.ts): found in the game's code, played by the game itself. Planned stories replace the stars.
    const picks = cache && !planned ? pickStars(cache, g) : [];
    const spans: { t0: number; t1: number; label: string; bars: number; video: number; score?: number; events?: boolean }[] = [];
    const stories: (FilmedPlan | null)[] = videoIds.map(() => null);
    // Waiting keeps reading the console: no event and no button press is lost during a shot.
    const pause = async (ms: number) => {
      const end = performance.now() + ms;
      while (performance.now() < end) {
        await wait(Math.min(POLL_MS, end - performance.now()), signal);
        await poll();
      }
    };
    const io: Io = {
      trigger: (step) => invoke<string>("trigger_run", { studioId: studio, step }),
      press: (x, y) => invoke("studio_press", { studioId: studio, x, y }),
      wait: pause,
      play: async (seconds) => {
        await io.trigger({ do: "hold", seconds: 0 });
        // The game closed its own view: that was the end of it.
        const end = dirT() + seconds;
        for (let open = false, shut = 0; dirT() < end && shut < 2;) {
          await pause(Math.min(2, Math.max(0.1, end - dirT())) * 1000);
          const now = (await io.trigger({ do: "hold", seconds: 0 })) === "ok game view";
          open ||= now;
          shut = open && !now ? shut + 1 : 0;
          if (recording && shut === 0 && dirT() - capStart >= SEG_SWAP_S && end - dirT() > 3) { await stopCap(); await startCap(); }
        }
        await io.trigger({ do: "hold", seconds: 60 });
      },
    };
    const scan = { mcp: studioText(studio), api: (body: Record<string, unknown>) => call("/api/games/scan", { ...body, videoId: videoIds[0] }), gameId };
    const restartCap = async () => { if (dirT() - capStart > 3) { await stopCap(); await startCap(); } };
    const repaired = async (p: Played) => {
      void invoke("log_error", { msg: `highlight ${p.highlight.id}: ${p.error ?? p.measured}` });
      const errors = consoleErrors(textOf(await mcp("get_console_output", { studio_id: studio })));
      return repair(scan, p, errors).catch(() => null);
    };
    /** Setup (not recorded) and the shot itself, in its own recording. A failed step is an answer, not an exception. */
    const attempt = async (shot: PlannedShot, recorded: Map<string, HValue>): Promise<Played> => {
      await io.trigger({ do: "hold", seconds: 60 });
      await stopCap();
      await leaveGameView(io);
      // Waits at the very start of a setup are for the game's own intro: over by now, except in the first shot.
      const first = shot.setup.findIndex((s) => s.do !== "wait"), lead = shot.setup.slice(0, first < 0 ? undefined : first);
      const intro = lead.reduce((n, s) => n + (s.do === "wait" ? s.seconds : 0), 0);
      const setup = intro >= 10 && dirT() > intro ? shot.setup.slice(lead.length) : shot.setup;
      try { await runSteps(setup, io, recorded); } catch (e) {
        if (!(e instanceof StepError)) throw e;
        return { highlight: shot, t0: dirT(), t1: dirT(), works: false, measured: "", bars: 0, error: `setup: ${e.message}` };
      }
      await startCap();
      const p = await playHighlight(shot, io, recorded, dirT, (measured, t0, t1) => shotWorked(shot.expect, measured, reader.feed("").events.some((e) => e.t >= t0 && e.t <= t1)));
      await io.trigger({ do: "hold", seconds: 60 }); // he does not wander off between shots
      await stopCap();
      return p;
    };
    // An AI call can outlast a hold (60 s at most): renewed while waiting, and the console is still read.
    const holding = async <T>(work: Promise<T>): Promise<T> => {
      let done = false, held = -Infinity;
      const result = work.finally(() => { done = true; });
      result.catch(() => {}); // awaited below; a cancel may leave before that
      while (!done) {
        if (performance.now() - held >= HOLD_RENEW_MS) { held = performance.now(); await io.trigger({ do: "hold", seconds: 60 }); }
        await pause(POLL_MS);
      }
      return result;
    };
    /** Is the finished thing in the recordings of this shot, looked at these parts of it? Two tries. */
    const see = async (shot: PlannedShot, p: Played, result: string, ats: number[]) => {
        // Only this shot's own recordings: the ending of another shot proves nothing.
        const own = recs.filter((r) => r.startT < p.t1 && r.startT + r.durS > p.t0);
        if (!own.length) return null;
        const dir = await invoke<string>("work_dir"), paths: string[] = [];
        for (const [n, at] of ats.entries()) {
          const jpg = `${dir}/clips/${uuid()}-${n + 1}.jpg`;
          files.push(jpg);
          const t = p.t0 + (p.t1 - p.t0) * at, r = recAt(own, t)!;
          const s = Math.max(0, Math.min(t - r.startT, r.durS - 0.2));
          await invoke("ffmpeg_run", { job: `ff-${uuid()}`, args: ["-y", "-hide_banner", "-loglevel", "error", "-nostats", "-ss", String(s), "-i", r.path, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "6", jpg], totalS: 1 });
          paths.push(jpg);
        }
        const stills = await invoke<string[]>("read_jpegs", { paths });
        let v = null as { shown?: boolean; best?: number; why?: string } | null;
        for (let n = 0; n < 2 && v?.shown === undefined; n++) {
          v = (await holding(scan.api({ step: "see", gameId, what: shot.whatTheViewerSees, result, stills }).catch(() => null))) as typeof v;
          signal.throwIfAborted();
        }
        return v;
    };
    /**
     * The ending is looked at while Studio still runs; an ending nobody could check does not count.
     * So is a shot the measurements missed: games that move what is already there (a wave, a bridge) add nothing new.
     */
    const look = async (shot: PlannedShot, p: Played, result: string | undefined): Promise<Played> => {
      if (p.error || !recs.length || (p.works && result === undefined)) return p;
      try {
        const v = await see(shot, p, result ?? shot.whatTheViewerSees.slice(0, 200), LOOK_AT);
        return v?.shown ? { ...p, works: true } : { ...p, works: false, measured: `the picture does not show it: ${v?.why ?? "nobody could check"}` };
      } catch (e) {
        if (signal.aborted) throw e;
        void invoke("log_error", { msg: `look: ${errText(e)}` });
        return { ...p, works: false, measured: "the ending could not be checked" };
      }
    };
    /** A long take of a making process ends on the finished thing itself. When (Director clock), or null. */
    const endingIn = async (shot: PlannedShot, p: Played, result: string): Promise<number | null> => {
      if (!recs.length || p.t1 - p.t0 < LONG_TAKE_S) return null;
      const ats = [0.44, 0.52, 0.6, 0.68, 0.76, 0.84, 0.92, 0.98];
      try {
        const v = await see(shot, p, result, ats);
        return v?.shown ? p.t0 + (p.t1 - p.t0) * ats[(v.best || ats.length) - 1]! : null;
      } catch (e) {
        if (signal.aborted) throw e;
        void invoke("log_error", { msg: `look: ${errText(e)}` });
        return null;
      }
    };
    /** One planned shot. Null: it did not show what it was planned for. A story gets one repair: an AI call takes minutes. */
    const filmShot = async (shot: PlannedShot, recorded: Map<string, HValue>, story: { repairs: number; failed: boolean }, result?: string): Promise<Played | null> => {
      const p = await look(shot, await attempt(shot, recorded), result);
      if (p.works) return p;
      story.failed ||= !!p.error;
      if (!story.repairs || dirT() >= maxS * 0.6) {
        void invoke("log_error", { msg: `highlight ${shot.id}: ${p.error ?? p.measured}` });
        return null;
      }
      story.repairs--;
      const fixed = await holding(repaired(p));
      if (!fixed) return null;
      await runSteps(shot.cleanup, io, recorded).catch(() => {});
      // The setup runs again (the repaired one): he may stand somewhere else by now.
      const again = await look(shot, await attempt({ ...shot, setup: fixed.setup, steps: fixed.steps, cleanup: fixed.cleanup }, recorded), result);
      story.failed ||= !!again.error;
      return again.works ? again : null;
    };
    const filmStories = async () => {
      await io.trigger({ do: "hold", seconds: 60 });
      await wait(1500, signal); // the Director finishes its step
      const over = () => !!reader.feed("").done; // the Director ended its run: nothing more to film
      /** A step that fails because Studio is gone is not the plan's fault: it goes back, and no other is used up. */
      const studioGone = async (plan: (typeof cache & object)["plans"][number]) => {
        const there = await mcp("get_studio_state", { studio_id: studio }).then((r) => textOf(r).includes("Client"), () => false);
        if (there) return;
        cache!.plans.unshift(plan);
        saveCache(gameId, cache!);
        throw new Error(STUDIO_CLOSED);
      };
      const keep = (video: number, story: FilmedPlan, mine: typeof spans) => {
        spans.push(...mine.flatMap((s) => splitSpan(recs, s)));
        cache!.told = [...cache!.told, story.premise].slice(-48);
        saveCache(gameId, cache!);
        stories[video] = story;
      };
      for (let video = 0; video < g; video++) {
        const parts: { mine: typeof spans; story: FilmedPlan }[] = [];
        while (!stories[video] && cache!.plans.length && dirT() < maxS * 0.85 && !over()) {
          const plan = cache!.plans.shift()!;
          saveCache(gameId, cache!);
          const recorded = new Map<string, HValue>();
          const filmed: boolean[] = [];
          const mine: typeof spans = [];
          const story = { repairs: 1, failed: false };
          let ended = false;
          const skipped = new Set<number>();
          try {
            while (storyState(filmed, plan.shots.length) === "open" && !over()) {
              const shot = plan.shots[filmed.length]!;
              if (ended) { filmed.push(true); skipped.add(filmed.length - 1); continue; } // the finished thing is already in the long take
              const p = await filmShot(shot, recorded, story, filmed.length === plan.shots.length - 1 ? plan.result : undefined);
              filmed.push(!!p);
              onProgress((video + filmed.length / plan.shots.length) / g);
              if (!p) continue;
              const label = shot.oneIn ? spanLabel(shot) : `PLANNED ${shot.title}: ${shot.whatTheViewerSees}`.replace(/;/g, ",").slice(0, 110);
              const end = shot.camera === "game" && filmed.length < plan.shots.length ? await endingIn(shot, p, plan.result) : null;
              if (end !== null) {
                // The result is its own moment. What comes after it is the next round: not used.
                const from = Math.max(p.t0 + 2, end - 1.5);
                mine.push({ t0: p.t0, t1: from, label, bars: p.bars, video, events: true, score: 0.9 });
                mine.push({ t0: from, t1: Math.max(from + 2, Math.min(p.t1, end + 2)), label: `PLANNED The result: ${plan.result}`.replace(/;/g, ",").slice(0, 110), bars: p.bars, video, events: true, score: 1 });
                ended = true;
                continue;
              }
              // at least 2 s, or buildMoments drops it
              mine.push({ t0: p.t0, t1: Math.max(p.t1, p.t0 + 2), label, bars: p.bars, video, events: true, score: shot.oneIn || filmed.length === plan.shots.length ? 1 : 0.9 });
            }
          } catch (e) {
            if (signal.aborted || errText(e) === DISK_FULL) throw e;
            void invoke("log_error", { msg: `story ${plan.id}: ${errText(e)}` });
            if (!(e instanceof StepError)) await studioGone(plan);
          }
          // a failed step comes back as a StepError, also when Studio is simply closed
          if (story.failed && storyState(filmed, plan.shots.length) === "bad") await studioGone(plan);
          const told: FilmedPlan = {
            premise: plan.premise, goal: plan.goal, problem: plan.problem, result: plan.result, turn: plan.turn, facts: plan.facts.map((f) => f.text),
            shots: plan.shots.map((s, i) => ({ what: `${s.title}: ${s.whatTheViewerSees}`.slice(0, 120), filmed: !!filmed[i] && !skipped.has(i) })),
          };
          if (storyState(filmed, plan.shots.length) === "good") keep(video, told, mine);
          else if (mine.length) parts.push({ mine, story: told });
          void invoke("log_error", { msg: `story ${plan.id}: filmed ${filmed.filter(Boolean).length} of ${plan.shots.length} shots` });
        }
        // No story is whole: the shots that did work still make a video. The writer sees which ones are missing.
        const rest = stories[video] ? null : fromParts(parts.map((x) => x.story));
        if (rest) keep(video, rest, parts.flatMap((x) => x.mine));
      }
      await io.trigger({ do: "hold", seconds: 0 });
    };
    const film = async (pick: (typeof picks)[number], video: number) => {
      const recorded = new Map();
      await io.trigger({ do: "hold", seconds: 60 });
      await wait(1500, signal); // the Director finishes its step
      await stopCap(); await startCap();
      const setup = pick.star.setup;
      if (setup.length) {
        // The ordinary version first: without it nobody knows the rare one is rare.
        const from = setup.findIndex((s) => s.do === "press" || s.do.startsWith("fire_"));
        await runSteps(setup.slice(0, Math.max(0, from)), io, recorded);
        const t0 = dirT();
        await runSteps(setup.slice(Math.max(0, from)), io, recorded);
        spans.push({ t0, t1: Math.min(dirT(), t0 + 7.5), label: normalLabel(pick.star), bars: 0, video });
      }
      for (const h of pick.ladder) {
        await restartCap(); // one recording per highlight: never cut in two
        let p: Played = await playHighlight(h, io, recorded, dirT);
        if (!p.works) {
          const fixed = await repaired(p);
          if (fixed) {
            await restartCap();
            p = await playHighlight({ ...h, ...fixed, setup: h.setup }, io, recorded, dirT);
          }
        }
        const entry = cache!.highlights.find((x) => x.id === h.id)!;
        Object.assign(entry, p.works ? { steps: p.highlight.steps, cleanup: p.highlight.cleanup, verified: true, note: "" } : { note: "broken" });
        if (p.works) spans.push({ t0: p.t0, t1: p.t1, label: spanLabel(h), bars: p.bars, video });
        await wait(1200, signal);
      }
      if (spans.some((s) => s.video === video && s.label === spanLabel(pick.star))) cache!.used.push(pick.star.id);
      saveCache(gameId, cache!);
      await io.trigger({ do: "hold", seconds: 0 });
    };
    let next = 0, filmedAt = picks.length ? Infinity : 0, endS = maxS;
    try {
      if (planned) {
        await pause(PLAN_START_S * 1000);
        await filmStories().catch((e) => { if (signal.aborted || [DISK_FULL, STUDIO_CLOSED].includes(errText(e))) throw e; void invoke("log_error", { msg: `story: ${errText(e)}` }); });
        endS = 0; // no free play: a video without a story is not made (pipeline.ts)
      }
      while (endS > 0) {
        await wait(POLL_MS, signal);
        const d = await poll();
        const t = dirT();
        onProgress(Math.min(1, t / maxS));
        // star k is filmed inside video k's slice of the session (1 video: at HIGHLIGHT_AT_S as before)
        if (next < picks.length && t >= HIGHLIGHT_AT_S + next * (maxS / g)) {
          const k = next++;
          // Whatever goes wrong here, the video goes on without the highlight. Cancel and a full disk still stop it.
          await film(picks[k]!, k).catch((e) => { if (signal.aborted || errText(e) === DISK_FULL) throw e; void invoke("log_error", { msg: `highlight: ${errText(e)}` }); });
          filmedAt = dirT();
        }
        if (!planned && g === 1 && spans.length > 0 && t > filmedAt + 5) break; // the star is filmed, a few more seconds for the ending
        if (d.done || t >= endS || (!planned && g === 1 && t >= EARLY_S && d.events.filter((e) => e.strength >= 0.5).length >= 8 && d.events.some((e) => e.strength >= 0.74 && t - e.t > 4))) break;
        if (t - capStart >= SEG_S) { await stopCap(); await startCap(); }
        if (ai && !inflight && d.state?.ready && !d.state.busy && t - lastAsk >= ASK_GAP_S) {
          lastAsk = t; inflight = true;
          void ask(d.state, t).finally(() => { inflight = false; });
        }
      }
      await stopCap();
    } catch (e) {
      // A late failure keeps the footage that is already on disk.
      if (signal.aborted || [DISK_FULL, STUDIO_CLOSED].includes(errText(e)) || !recs.length) throw e;
      void invoke("log_error", { msg: `recording ended early: ${errText(e)}` });
      await stopCap().catch(() => {}); // does nothing unless a segment is still recording
    }
    const final = reader.feed("");
    await stopStudio();
    if (!recs.length) throw new Error("Studio did not record anything. Try again.");
    return { recs, infos, final, spans, stories, planned, facts: reader.facts() };
  };
  return { film: filmGame, stop: stopStudio };
}
