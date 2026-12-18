import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HighlightSchema } from "@bloxreel/shared";

const fake = vi.hoisted(() => ({ invoke: (_cmd: string, _args: any): any => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (cmd: string, args: any = {}) => fake.invoke(cmd, args) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/path", () => ({ resolveResource: async (p: string) => `/res/${p}` }));

import { saveCache, setScanAllowed } from "./highlights";
import { runBatch, type VideoState } from "./pipeline";

const VIDEO = "11111111-1111-4111-8111-111111111111";
const game = { id: "g1", name: "Tycoon", placeId: 5, universeId: 9 };
const text = (t: unknown) => ({ content: [{ type: "text", text: typeof t === "string" ? t : JSON.stringify(t) }] });

/** A Studio, ffmpeg and server that behave; `over` replaces single commands. The Director ends its run after 40 s. */
function world(over: Record<string, (a: any) => any> = {}) {
  const calls: string[] = [], written = new Set<string>(), removed: string[] = [], ups: VideoState[] = [];
  const lengths = new Map<string, number>();
  const w = { errors: [] as string[], calls, written, removed, ups, playing: false, recording: false, count: (c: string) => calls.filter((x) => x === c).length };
  let run = 0, t0 = 0, cap0 = 0, rec = 0;
  const now = () => performance.now() / 1000;
  const line = (o: object) => `12:00 [BLOXREEL]${JSON.stringify({ run, ...o })}`;
  const tools: Record<string, (a: any) => any> = {
    list_roblox_studios: () => text({ studios: [{ id: "s1", name: "Tycoon", mode: "Edit", universeId: 9 }] }),
    start_stop_play: (a) => { w.playing = a.is_start; return text("ok"); },
    get_studio_state: () => text(w.playing ? "Edit, Client, Server" : "Edit"),
    video_capture: (a) => {
      w.recording = a.is_start;
      if (a.is_start) { cap0 = now(); return text("started"); }
      const src = `C:/tmp-capture-storage/${++rec}.mp4`;
      lengths.set(src, now() - cap0);
      return text({ status: "ok", artifacts: { video: src } });
    },
    get_console_output: () => {
      const t = now() - t0;
      return text([
        line({ type: "state", t, ready: true, busy: false, pos: [0, 0, 0], poi: [], btn: [], actions: [], stats: [{ n: "Wins", v: Math.floor(t) }] }),
        ...[12, 25].filter((x) => t > x).map((x) => line({ type: "event", t: x, kind: "number_jump", strength: 0.6, detail: "Wins: 0 -> 1" })),
        ...(t > 40 ? [line({ type: "done", t, reason: "time" })] : []),
      ].join("\n"));
    },
    search_game_tree: () => text("[]"),
    script_grep: () => text(""),
  };
  const routes: Record<string, (b: any) => any> = {
    "/api/videos/reserve": () => ({ videoId: VIDEO, isTrial: false }),
    "/api/agent/step": () => ({ result: null }),
    "/api/videos/refund": () => ({ ok: true }),
    "/api/videos/recipe": (b) => ({
      isTrial: false,
      recipe: {
        version: 2, format: "x", hookText: "Can I win?", hookEvidence: [], videoType: "gameplay_highlight", story: { goal: "", obstacle: "", result: "" },
        shots: b.frames.slice(0, 8).map((f: any) => ({ clipId: f.momentId, startS: 0, endS: 2, speed: 1, frame: "fill" })),
        lines: [], sfx: [], music: { trackId: "auto", energy: "mid" }, ending: { nameTag: "Tycoon" }, lengthS: 16, experimental: false, language: "en",
      },
    }),
  };
  const cmds: Record<string, (a: any) => any> = {
    work_dir: () => "/work", free_space_gb: () => 100,
    director_run: (a) => { if (a.kind === "start") { run = a.params.run; t0 = now(); } },
    import_clip: (a) => { const p = `/work/clips/${a.id}-raw.mp4`; written.add(p); lengths.set(p, lengths.get(a.src)!); return p; },
    ffprobe: (a) => JSON.stringify({ streams: [{ codec_type: "video", width: 1920, height: 1080, avg_frame_rate: "30/1", duration: String(lengths.get(a.path)) }, { codec_type: "audio" }] }),
    ffmpeg_run: (a) => { const out = a.args.at(-1); written.add(out); lengths.set(out, a.totalS); },
    read_jpegs: (a) => a.paths.map(() => "/9j/AA"),
    log_error: (a) => { w.errors.push(a.msg); },
    remove_files: (a) => { removed.push(...a.paths); },
    ...over,
  };
  fake.invoke = (cmd, a) => {
    const name = cmd === "mcp_call" ? `${a.tool}${a.args.is_start === undefined ? "" : a.args.is_start ? ":start" : ":stop"}` : cmd === "api_call" ? a.path : cmd === "upload_video" ? `upload:${a.kind}` : cmd === "director_run" ? `director:${a.params.kind ?? a.kind}` : cmd;
    calls.push(name);
    if (cmd === "mcp_call") return tools[a.tool]!(a.args);
    if (cmd === "api_call") return (over[a.path] ?? routes[a.path])!(a.body);
    return cmds[cmd]?.(a);
  };
  return w;
}
type World = ReturnType<typeof world>;

/** Runs one video on fake time. `until` aborts the batch as soon as it is true. */
async function make(w: World, until?: () => boolean) {
  const abort = new AbortController();
  let over = false;
  const done = runBatch(game, 1, abort.signal, (v) => w.ups.push(v)).finally(() => { over = true; });
  for (let i = 0; i < 20_000 && !over; i++) {
    await vi.advanceTimersByTimeAsync(100);
    if (until?.()) abort.abort();
  }
  expect(over).toBe(true);
  await done;
  return w.ups.at(-1)!;
}
/** True after every ending: nothing left running or on the disk. */
function clean(w: World) {
  expect([w.playing, w.recording]).toEqual([false, false]);
  expect(w.count("director:stop")).toBe(1);
  expect([...w.written].filter((f) => !w.removed.includes(f))).toEqual([]);
}

beforeEach(() => { vi.useFakeTimers(); setScanAllowed(false); });
afterEach(() => { vi.useRealTimers(); });

it("a paid video: every step in order, Studio stopped, files removed, no refund", async () => {
  const w = world();
  expect(await make(w)).toMatchObject({ id: VIDEO, stage: "done" });
  const order = ["mcp_connect", "list_roblox_studios", "free_space_gb", "/api/videos/reserve", "start_stop_play:start", "director:start", "video_capture:start", "video_capture:stop", "import_clip",
    "director:stop", "start_stop_play:stop", "ffmpeg_run", "upload:clip", "read_jpegs", "/api/videos/recipe", "upload:final", "remove_files"];
  expect([...new Set(w.calls)].filter((c) => order.includes(c))).toEqual(order);
  expect(w.written).toContain(`/work/${VIDEO}-final.mp4`);
  expect(w.count("upload:final")).toBe(1);
  expect(w.count("/api/videos/refund")).toBe(0);
  clean(w);
});

it("the internet drops for 5 minutes in the last upload: the video is still delivered, once", async () => {
  let downAt = 0, delivered = 0;
  const w = world({ upload_video: (a) => {
    if (a.kind === "clip") return;
    downAt ||= Date.now();
    if (Date.now() - downAt < 5 * 60_000) throw "network: part upload failed";
    expect(w.removed).toEqual([]); // the finished file is still there
    delivered++;
  } });
  expect(await make(w)).toMatchObject({ stage: "done" });
  expect(w.ups.some((v) => v.stage === "uploading" && v.note === "Waiting for the internet...")).toBe(true);
  expect(delivered).toBe(1);
  expect(w.calls.filter((c) => c === "/api/videos/recipe")).toHaveLength(1);
  expect(w.count("/api/videos/refund")).toBe(0);
  clean(w);
});

it.each([["no internet for good", "network: part upload failed", 11], ["refused by the server", 'http 409: {"error":"No upload in progress"}', 1]])("%s: one refund, Studio stopped, files removed", async (_n, error, tries) => {
  const w = world({ upload_video: (a) => { if (a.kind === "final") throw error; } });
  expect((await make(w)).stage).toBe("failed");
  expect(w.count("upload:final")).toBe(tries);
  expect(w.count("/api/videos/refund")).toBe(1);
  clean(w);
});

it("cancel while waiting for the internet stops at once", async () => {
  const w = world({ upload_video: () => { throw "network: x"; } });
  expect((await make(w, () => w.ups.at(-1)?.note !== undefined)).stage).toBe("failed");
  expect(w.count("upload:clip")).toBe(1);
  expect(w.count("/api/videos/refund")).toBe(1);
  clean(w);
});

it("cancel while recording: Studio stopped, one refund", async () => {
  const w = world();
  expect(await make(w, () => w.recording)).toMatchObject({ stage: "failed" });
  expect(w.count("video_capture:stop")).toBe(1);
  expect(w.count("/api/videos/refund")).toBe(1);
  expect(w.count("upload:clip")).toBe(0);
  clean(w);
});

it("a highlight that throws does not fail the video", async () => {
  setScanAllowed(true);
  const star = HighlightSchema.parse({
    id: "time", title: "Time", whyExciting: "w", oneIn: 10000, evidence: { script: "A.B", line: 1, quote: "q" }, whatTheViewerSees: "s", seconds: 2, camera: "game", group: "g",
    steps: [{ do: "fire_client", remote: "A.B", args: [] }],
  });
  saveCache(game.id, { fingerprint: "f", used: [], highlights: [{ ...star, verified: false, note: "" }] });
  const w = world({ trigger_run: () => { throw "execute_luau refused"; } });
  expect(await make(w)).toMatchObject({ stage: "done" });
  expect(w.count("trigger_run")).toBe(1);
  expect(w.count("upload:final")).toBe(1);
  expect(w.count("/api/videos/refund")).toBe(0);
  clean(w);
});
