import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HighlightSchema, StoryPlanSchema } from "@bloxreel/shared";

const fake = vi.hoisted(() => ({ invoke: (_cmd: string, _args: any): any => {} }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (cmd: string, args: any = {}) => fake.invoke(cmd, args) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/path", () => ({ resolveResource: async (p: string) => `/res/${p}` }));

import { loadCache, saveCache, setScanAllowed } from "./highlights";
import { BLIND } from "./studio";
import { QUIT, resumeUploads, runBatch, splitMoments, stopBatch, type VideoState } from "./pipeline";

const VIDEO = "11111111-1111-4111-8111-111111111111";
const game = { id: "g1", name: "Tycoon", placeId: 5, universeId: 9 };
const text = (t: unknown) => ({ content: [{ type: "text", text: typeof t === "string" ? t : JSON.stringify(t) }] });

/** A Studio, ffmpeg and server that behave; `over` replaces single commands. The Director ends its run after 40 s. */
function world(over: Record<string, (a: any) => any> = {}) {
  const calls: string[] = [], written = new Set<string>(), removed: string[] = [], ups: VideoState[] = [];
  const lengths = new Map<string, number>();
  const w = { doneAt: 40, errors: [] as string[], tools: {} as Record<string, (a: any) => any>, routes: {} as Record<string, (a: any) => any>, calls, written, removed, ups, playing: false, recording: false, count: (c: string) => calls.filter((x) => x === c).length };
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
        ...(t > w.doneAt ? [line({ type: "done", t, reason: "time" })] : []),
      ].join("\n"));
    },
    search_game_tree: () => text("[]"),
    script_grep: () => text(""),
  };
  const routes: Record<string, (b: any) => any> = {
    "/api/videos/reserve": () => ({ videoId: VIDEO, isTrial: false }),
    "/api/agent/step": () => ({ result: null }),
    "/api/videos/refund": () => ({ ok: true }),
    "/api/games/scan": () => ({}),
    "/api/videos/recipe": (b) => ({
      isTrial: false,
      recipe: {
        version: 2, format: "challenge", hookText: "Can I win?", hookEvidence: [], videoType: "gameplay_highlight", story: { goal: "", obstacle: "", result: "" },
        shots: Array.from({ length: 8 }, (_, i) => ({ clipId: b.frames[i % b.frames.length].momentId, startS: 0, endS: 2, speed: 1, frame: "fill" })),
        lines: [], sfx: [], music: { trackId: "auto", energy: "mid" }, ending: { nameTag: "Tycoon" }, lengthS: 16, experimental: false, language: "en",
      },
    }),
  };
  const cmds: Record<string, (a: any) => any> = {
    work_dir: () => "/work", free_space_gb: () => 100,
    director_run: (a) => { if (a.kind === "start") { run = a.params.run; t0 = now(); } },
    import_clip: (a) => { const p = `/work/clips/${a.id}-raw.mp4`; written.add(p); lengths.set(p, lengths.get(a.src)!); return p; },
    ffprobe: (a) => JSON.stringify({ streams: [{ codec_type: "video", width: 1920, height: 1080, avg_frame_rate: "30/1", duration: String(lengths.get(a.path)) }, { codec_type: "audio" }] }),
    pending_uploads: () => [],
    ffmpeg_check: () => {},
    ffmpeg_run: (a) => { const out = a.args.at(-1); written.add(out); lengths.set(out, a.totalS); },
    read_jpegs: (a) => a.paths.map(() => "/9j/AA"),
    log_error: (a) => { w.errors.push(a.msg); },
    remove_files: (a) => { removed.push(...a.paths); },
    ...over,
  };
  Object.assign(w, { tools, routes });
  fake.invoke = (cmd, a) => {
    const name = cmd === "mcp_call" ? `${a.tool}${a.args.is_start === undefined ? "" : a.args.is_start ? ":start" : ":stop"}` : cmd === "api_call" ? a.path : cmd === "upload_video" ? `upload:${a.kind}` : cmd === "director_run" ? `director:${a.params.kind ?? a.kind}` : cmd;
    calls.push(name);
    if (cmd === "mcp_call") return (over[a.tool] ?? tools[a.tool])!(a.args);
    if (cmd === "api_call") return (over[a.path] ?? routes[a.path])!(a.body);
    return cmds[cmd]?.(a);
  };
  return w;
}
type World = ReturnType<typeof world>;

/** Runs one video on fake time. `until` aborts the batch as soon as it is true. */
async function make(w: World, until?: () => boolean, count = 1, stopAfter?: () => boolean) {
  const abort = new AbortController();
  let over = false;
  const done = runBatch(game, count, abort.signal, (v) => w.ups.push(v), stopAfter).finally(() => { over = true; });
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
  saveCache(game.id, { fingerprint: "f", used: [], told: [], plans: [], scripts: [], highlights: [{ ...star, verified: false, note: "" }] });
  const w = world({ trigger_run: () => { throw "execute_luau refused"; } });
  expect(await make(w)).toMatchObject({ stage: "done" });
  expect(w.count("trigger_run")).toBe(1);
  expect(w.count("upload:final")).toBe(1);
  expect(w.count("/api/videos/refund")).toBe(0);
  clean(w);
});

it("a planned story is filmed shot by shot and told to the recipe call", async () => {
  setScanAllowed(true);
  const shot = (id: string) => ({ id, title: id, whyExciting: "w", oneIn: null, evidence: { script: "A.B", line: 1, quote: "q" }, whatTheViewerSees: "s", seconds: 3, camera: "game", group: "g", steps: [{ do: "play", seconds: 2 }] });
  const plan = StoryPlanSchema.parse({ id: "p", remake: "catch", premise: "Can I?", goal: "g", problem: "p", result: "r", facts: [{ text: "true", quote: "q" }], shots: [shot("a"), shot("b"), shot("c")] });
  saveCache(game.id, { fingerprint: "f", used: [], told: [], scripts: [], highlights: [], plans: [plan] });
  const bodies: any[] = [];
  const w = world({
    trigger_run: (a) => (a.step.do === "report" ? "added=9 camera=0.0 bars=0.000" : "ok"),
    "/api/games/scan": () => ({ shown: true, why: "" }),
    "/api/videos/recipe": (b) => { bodies.push(b); return w.routes["/api/videos/recipe"]!(b); },
  });
  expect(await make(w)).toMatchObject({ stage: "done" });
  expect(w.errors).toContain("story p: filmed 3 of 3 shots");
  expect(bodies[0].plan).toMatchObject({ premise: "Can I?", facts: ["true"], shots: [{ what: "a: s", filmed: true }, { filmed: true }, { filmed: true }] });
  expect(loadCache(game.id)!.plans).toEqual([]);
  expect(w.count("import_clip")).toBe(4); // the first free play and one per shot: nothing after the last story
  clean(w);
});

/** A planned shot: setup and steps are tools the fake Studio can be told to miss. */
const planShot = (id: string, over: { setup?: string; step?: string } = {}) => ({
  id, title: id, whyExciting: "w", oneIn: null, evidence: { script: "A.B", line: 1, quote: "q" }, whatTheViewerSees: "s", seconds: 3, camera: "game", group: "g",
  setup: [{ do: "equip", tool: over.setup ?? "ok" }], steps: [{ do: "equip", tool: over.step ?? "ok" }], cleanup: [{ do: "equip", tool: "clean" }],
});
/** A Studio where the tools "bad" and "never" are missing; the repair answers with `fix` after `ms`. */
function storyWorld(shots: ReturnType<typeof planShot>[][], fix: (h: any) => object = (h) => h, ms = 0, over: Record<string, (a: any) => any> = {}, see: (b: any) => any = () => ({ shown: true, why: "" })) {
  setScanAllowed(true);
  const plans = shots.map((s, i) => StoryPlanSchema.parse({ id: `p${i + 1}`, remake: "catch", premise: `P${i + 1}`, goal: "g", problem: "p", result: "r", shots: s }));
  saveCache(game.id, { fingerprint: "f", used: [], told: [], scripts: [], highlights: [], plans });
  const tools: string[] = [], bodies: any[] = [], notes: string[] = [], holds: number[] = [], looks: any[] = [], fixes: any[] = [];
  let repairs = 0;
  const w = world({
    trigger_run: (a) => {
      if (a.step.do === "report") return "added=9 camera=0.0 bars=0.000";
      if (a.step.do === "hold") holds.push(a.step.seconds);
      if (a.step.do !== "equip") return "ok";
      tools.push(a.step.tool);
      return ["bad", "never"].includes(a.step.tool) ? "error: no such tool" : "ok";
    },
    "/api/games/scan": (b) => {
      if (b.step === "see") { looks.push(b); return see(b); }
      repairs++; fixes.push(b);
      return new Promise((res) => setTimeout(() => res({ highlight: fix(b.highlight) }), ms));
    },
    "/api/videos/recipe": (b) => { bodies.push(b); return w.routes["/api/videos/recipe"]!(b); },
    upload_video: (a) => { if (a.kind === "clip") notes.push(a.clip.note); },
    ...over,
  });
  w.doneAt = 900; // a planned run is long
  return { w, tools, bodies, notes, holds, looks, fixes, repairs: () => repairs };
}

it("a failed setup is repaired and run again; the story's second failure gets no repair", async () => {
  const t = storyWorld([[planShot("a", { setup: "bad" }), planShot("b", { step: "never" }), planShot("c"), planShot("d"), planShot("e")]],
    (h) => ({ ...h, setup: [{ do: "equip", tool: "fixed" }] }), 100_000);
  expect(await make(t.w)).toMatchObject({ stage: "done" });
  expect(t.repairs()).toBe(1);
  expect(t.tools.slice(0, 5)).toEqual(["bad", "clean", "fixed", "ok", "clean"]);
  expect(t.w.errors).toContain("story p1: filmed 4 of 5 shots");
  expect(t.bodies[0].plan.shots.map((s: any) => s.filmed)).toEqual([true, false, true, true, true]);
  expect(t.holds.length).toBeGreaterThan(10); // renewed during the 100 s repair
  clean(t.w);
});

it("the last shot fails twice: the story is dropped with its spans and the next plan is filmed for the same video", async () => {
  const t = storyWorld([[planShot("old1"), planShot("old2"), planShot("old3", { step: "never" })], [planShot("new1"), planShot("new2"), planShot("new3")]]);
  expect(await make(t.w)).toMatchObject({ stage: "done" });
  expect(t.repairs()).toBe(1);
  expect(t.w.errors).toEqual(expect.arrayContaining(["story p1: filmed 2 of 3 shots", "story p2: filmed 3 of 3 shots"]));
  expect(t.bodies[0].plan.premise).toBe("P2");
  expect(t.notes.some((n) => n.includes("PLANNED new3"))).toBe(true);
  expect(t.notes.some((n) => n.includes("PLANNED old"))).toBe(false);
  clean(t.w);
});

it("no story is whole: the shots that worked still make a video", async () => {
  const t = storyWorld([[planShot("a1"), planShot("a2"), planShot("a3", { step: "never" })], [planShot("b1"), planShot("b2"), planShot("b3", { step: "never" })]]);
  expect(await make(t.w)).toMatchObject({ stage: "done" });
  expect(t.bodies[0].plan.shots.map((x: any) => x.filmed)).toEqual([true, true, true, true, false]);
  expect(["a1", "b2"].every((x) => t.notes.some((n) => n.includes(`PLANNED ${x}`)))).toBe(true);
  clean(t.w);
});

const abc = (p: string) => [planShot(`${p}1`), planShot(`${p}2`), planShot(`${p}3`)];
const empty = { shown: false, why: "an empty counter" };

it("an ending that is not seen is repaired and filmed again", async () => {
  let n = 0;
  const t = storyWorld([abc("a")], undefined, 0, {}, () => (n++ ? { shown: true, why: "" } : empty));
  expect(await make(t.w)).toMatchObject({ stage: "done" });
  expect(t.looks).toHaveLength(2); // the last shot only, both times
  expect(t.looks[0]).toMatchObject({ what: "s", result: "r", videoId: VIDEO, stills: Array(8).fill("/9j/AA") });
  expect(t.fixes).toHaveLength(1);
  expect(t.fixes[0].measured).toBe("the picture does not show it: an empty counter");
  expect(t.w.errors).toContain("story p1: filmed 3 of 3 shots");
  clean(t.w);
});

it("a long take that ends on the finished thing: the last shot is not filmed any more", async () => {
  const [a, b, c] = abc("a");
  const t = storyWorld([[a!, { ...b!, steps: [{ do: "play", seconds: 20 } as any] }, c!]], undefined, 0, {}, () => ({ shown: true, best: 6, why: "" }));
  expect(await make(t.w)).toMatchObject({ stage: "done" });
  expect(t.looks).toHaveLength(1);
  expect(t.looks[0].stills).toHaveLength(8);
  expect(t.notes.some((n) => n.includes("PLANNED The result: r"))).toBe(true);
  expect(t.notes.some((n) => n.includes("PLANNED a3"))).toBe(false);
  expect(t.w.errors).toContain("story p1: filmed 3 of 3 shots");
  clean(t.w);
});

it("an ending that is not seen twice: the next plan", async () => {
  const t = storyWorld([abc("old"), abc("new")], undefined, 0, {}, () => (t.looks.length < 3 ? empty : { shown: true, why: "" }));
  expect(await make(t.w)).toMatchObject({ stage: "done" });
  expect(t.w.errors).toEqual(expect.arrayContaining(["story p1: filmed 2 of 3 shots", "story p2: filmed 3 of 3 shots"]));
  expect(t.bodies[0].plan.premise).toBe("P2");
  clean(t.w);
});

it("a look that fails once is asked again", async () => {
  const t = storyWorld([abc("a")], undefined, 0, {}, () => { if (t.looks.length < 2) throw "http 500: x"; return { shown: true, why: "" }; });
  expect(await make(t.w)).toMatchObject({ stage: "done" });
  expect(t.looks).toHaveLength(2);
  expect(t.w.errors).toContain("story p1: filmed 3 of 3 shots");
  clean(t.w);
});

it.each([["fails", () => { throw "http 500: x"; }], ["says nothing", () => ({})]])("an ending nobody could check (the look %s) makes no video", async (_n, see) => {
  const t = storyWorld([abc("a")], undefined, 0, {}, see);
  expect(await make(t.w)).toMatchObject({ stage: "failed" });
  expect(t.w.count("/api/videos/refund")).toBe(1);
  expect(t.w.count("/api/videos/recipe")).toBe(0);
  clean(t.w);
});

it("cancel during the look still cancels", async () => {
  const t = storyWorld([abc("a")], undefined, 0, {}, () => new Promise(() => {}));
  expect(await make(t.w, () => t.looks.length > 0)).toMatchObject({ stage: "failed", error: "Cancelled." });
  expect(t.w.count("/api/videos/refund")).toBe(1);
  clean(t.w);
});

it("no story filmed: the video fails and is refunded", async () => {
  const t = storyWorld([[planShot("a", { step: "never" }), planShot("b", { step: "never" }), planShot("c")]]);
  expect(await make(t.w)).toMatchObject({ stage: "failed", error: "We could not film a good story this time. Your video credit is back, so please try again." });
  expect(t.w.count("/api/videos/refund")).toBe(1);
  expect(t.w.count("/api/videos/recipe")).toBe(0);
  expect(t.w.count("upload:clip")).toBe(0);
  clean(t.w);
});

it("three videos from one recording: one Play session, disjoint moments, three finals", async () => {
  const ids = ["22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"];
  let n = 0;
  const bodies: any[] = [];
  const w = world({
    "/api/videos/reserve": () => ({ videoId: ids[n++], isTrial: false }),
    "/api/videos/recipe": (b) => {
      bodies.push(b);
      return { isTrial: false, recipe: {
        version: 2, format: "challenge", hookText: "Can I win?", hookEvidence: [], videoType: "gameplay_highlight", story: { goal: "", obstacle: "", result: "" },
        shots: Array.from({ length: 8 }, (_, i) => ({ clipId: b.frames[i % b.frames.length].momentId, startS: 0, endS: 2, speed: 1, frame: "fill" })),
        lines: [], sfx: [], music: { trackId: "auto", energy: "mid" }, ending: { nameTag: "Tycoon" }, lengthS: 16, experimental: false, language: "en",
      } };
    },
  });
  await make(w, undefined, 3);
  expect(w.count("start_stop_play:start")).toBe(1);
  expect(bodies.map((b) => b.videoId)).toEqual(ids);
  const moments = bodies.flatMap((b) => b.frames.map((f: any) => f.momentId));
  expect(moments.length).toBeGreaterThan(0);
  expect(new Set(moments).size).toBe(moments.length);
  expect(w.count("upload:final")).toBe(3);
  expect(w.count("/api/videos/refund")).toBe(0);
  clean(w);
});

it("Studio fails late in the recording: the video is made from what was recorded", async () => {
  const w = world({ get_console_output: () => { if (w.count("import_clip")) throw "Studio stopped"; return w.tools.get_console_output!({}); } });
  expect(await make(w)).toMatchObject({ stage: "done" });
  expect(w.errors.some((e) => e.startsWith("recording ended early: "))).toBe(true);
  expect(w.count("import_clip")).toBe(2);
  expect(w.count("/api/videos/refund")).toBe(0);
  clean(w);
});

it("a recipe that is not a recipe never reaches ffmpeg, and file names from the server are ignored", async () => {
  const w = world({ "/api/videos/recipe": (b) => {
    const r = w.routes["/api/videos/recipe"]!(b);
    return { ...r, recipe: { ...r.recipe, counters: [{ from: "0',movie=C\\:/secret.txt" }] } };
  } });
  expect(await make(w)).toMatchObject({ stage: "failed" });
  expect(w.count("ffmpeg_run")).toBeGreaterThan(0); // the clips were cut
  expect(w.count("upload:final")).toBe(0);
  const args: string[] = [];
  const v = world({
    "/api/videos/recipe": (b) => { const r = v.routes["/api/videos/recipe"]!(b); return { ...r, recipe: { ...r.recipe, style: "clip" }, voice: [{ path: "C:/secret.txt", durS: 1 }] }; },
    config: () => ({ testMode: false }),
    ffmpeg_run: (a) => { args.push(...a.args); v.written.add(a.args.at(-1)); },
  });
  await make(v);
  expect(args.length).toBeGreaterThan(0);
  expect(args.join(" ")).not.toContain("secret");
}, 20_000);

it("the internet drops during the recipe: asked again, one video", async () => {
  let drops = 2;
  const w = world({ "/api/videos/recipe": (b) => { if (drops-- > 0) throw "network: timed out"; return w.routes["/api/videos/recipe"]!(b); } });
  expect(await make(w)).toMatchObject({ stage: "done" });
  expect(w.count("/api/videos/recipe")).toBe(3);
  expect(w.ups.some((v) => v.stage === "editing" && v.note === "Waiting for the internet...")).toBe(true);
  expect(w.count("/api/videos/refund")).toBe(0);
  clean(w);
});

it("cancel while the recipe is written: the final render never starts", async () => {
  const w = world({ "/api/videos/recipe": (b) => new Promise((res) => setTimeout(() => res(w.routes["/api/videos/recipe"]!(b)), 5000)) });
  expect(await make(w, () => w.count("/api/videos/recipe") > 0)).toMatchObject({ stage: "failed", error: "Cancelled." });
  expect(w.written).not.toContain(`/work/${VIDEO}-final.mp4`);
  expect(w.count("upload:final")).toBe(0);
  expect(w.count("/api/videos/refund")).toBe(1);
  clean(w);
});

it("cancel after this video: the rest of the group is refunded", async () => {
  let n = 0;
  const w = world({ "/api/videos/reserve": () => ({ videoId: `${++n}${VIDEO.slice(1)}`, isTrial: false }) });
  await make(w, undefined, 3, () => w.count("/api/videos/recipe") > 0);
  expect(w.count("upload:final")).toBe(1);
  expect(w.count("/api/videos/refund")).toBe(2);
  expect(w.ups.filter((v) => v.stage === "failed").map((v) => v.error)).toEqual(["Cancelled.", "Cancelled."]);
  clean(w);
});

it("splitMoments: spans to part 0, no cut twice, balanced, in time order, max respected", () => {
  const plain: { score: number; t: number; span?: number }[] = Array.from({ length: 9 }, (_, i) => ({ score: (i * 7) % 10, t: 100 - i }));
  const spans = [{ score: 1, t: 5, span: 0 }, { score: 2, t: 3, span: 1 }];
  const parts = splitMoments([...plain, ...spans], 3);
  expect(parts[0]!.filter((c) => c.span !== undefined)).toHaveLength(2);
  expect(parts.slice(1).flat().some((c) => c.span !== undefined)).toBe(false);
  expect(parts.flat()).toHaveLength(11);
  expect(new Set(parts.flat()).size).toBe(11);
  const sizes = splitMoments(plain, 3).map((p) => p.length);
  expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  for (const p of parts) expect(p.map((c) => c.t)).toEqual([...p.map((c) => c.t)].sort((a, b) => a - b));
  expect(splitMoments(plain, 1, 4)[0]).toHaveLength(4);
  const byVideo = splitMoments([...plain, ...spans], 3, 12, (k) => (k === 0 ? 0 : 2));
  expect(byVideo[0]!.filter((c) => c.span === 0)).toHaveLength(1);
  expect(byVideo[2]!.filter((c) => c.span === 1)).toHaveLength(1);
  expect(byVideo[1]!.some((c) => c.span !== undefined)).toBe(false);
  expect(splitMoments([...plain, ...spans], 1, 12, () => 0, () => true)[0]).toHaveLength(5);
});

it("with stories a group is 3 videos; the batch stops after two groups without one", async () => {
  setScanAllowed(true);
  let n = 0;
  const w = world({ "/api/videos/reserve": () => ({ videoId: `${++n}${VIDEO.slice(1)}`, isTrial: false }), upload_video: () => { throw 'http 409: {"error":"No upload in progress"}'; } });
  await make(w, undefined, 9);
  expect(w.count("director:start")).toBe(2);
  expect(w.count("/api/videos/reserve")).toBe(6);
});

it("Studio closed mid-film: the plan is kept, no other is used, the user is told", async () => {
  const t = storyWorld([[planShot("a", { step: "kill" }), planShot("b"), planShot("c")], abc("next")], undefined, 0, {
    trigger_run: (a) => {
      if (a.step.tool !== "kill") return "ok";
      t.w.playing = false;
      return "error: gone";
    },
  });
  expect(await make(t.w)).toMatchObject({ stage: "failed", error: "Studio was closed or the play test was stopped. Open your game and try again." });
  expect(loadCache(game.id)!.plans.map((p) => p.id)).toEqual(["p1", "p2"]);
});

it("the Director is done: no more shots are started", async () => {
  const t = storyWorld([abc("a")]);
  t.w.doneAt = 1;
  expect(await make(t.w)).toMatchObject({ stage: "failed" });
  expect(t.tools).toEqual([]);
});

it("splitMoments: a story keeps at most 12 clips, every shot's ends and the whole result", () => {
  const cuts = [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2].map((span, t) => ({ score: 1, t, span }));
  const kept = splitMoments(cuts, 1, 12, () => 0, () => true)[0]!.map((c) => c.t);
  expect(kept).toHaveLength(12);
  expect(kept).toEqual(expect.arrayContaining([0, 4, 5, 9, 10, 11, 12, 13, 14]));
});

const BLOCKED_MSG = "Your antivirus or Windows blocked ffmpeg.exe in C:/x. Allow it in Windows Security > Protection history, or reinstall BloxReel. No video was used up.";

it("a blocked ffmpeg is found before a credit is reserved", async () => {
  const w = world({ ffmpeg_check: () => { throw BLOCKED_MSG; } });
  await expect(runBatch(game, 1, new AbortController().signal, () => {})).rejects.toBe(BLOCKED_MSG);
  expect(w.count("/api/videos/reserve")).toBe(0);
});

it("ffmpeg blocked during the batch: every credit back, no next group", async () => {
  setScanAllowed(false);
  let n = 0;
  const w = world({ "/api/videos/reserve": () => ({ videoId: `${++n}${VIDEO.slice(1)}`, isTrial: false }), ffmpeg_run: () => { throw BLOCKED_MSG; } });
  await make(w, undefined, 9);
  expect(w.count("director:start")).toBe(1);
  expect([w.count("/api/videos/reserve"), w.count("/api/videos/refund")]).toEqual([7, 7]);
  expect(w.ups.filter((v) => v.stage === "failed").every((v) => v.error === BLOCKED_MSG)).toBe(true);
});

it("cancel during a clip cut or the last upload says Cancelled and refunds", async () => {
  const w = world({ ffmpeg_run: () => new Promise((_res, rej) => setTimeout(() => rej("ffmpeg failed (None): "), 500)) });
  expect(await make(w, () => w.count("ffmpeg_run") > 0)).toMatchObject({ stage: "failed", error: "Cancelled." });
  const u = world({ upload_video: (a) => (a.kind === "final" ? new Promise(() => {}) : undefined) });
  expect(await make(u, () => u.count("upload:final") > 0)).toMatchObject({ stage: "failed", error: "Cancelled." });
  expect(u.count("/api/videos/refund")).toBe(1);
});

it("stopBatch aborts and does not wait longer than 15 s", async () => {
  const abort = new AbortController();
  let over = false;
  void stopBatch(abort, new Promise(() => {})).then(() => { over = true; });
  await vi.advanceTimersByTimeAsync(14_000);
  expect([abort.signal.aborted, over]).toEqual([true, false]);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(over).toBe(true);
});

it("a killed app's finished upload is sent again, and its file removed only then", async () => {
  const w = world({ pending_uploads: () => [{ videoId: "a", path: "/work/a-final.mp4" }, { videoId: "b", path: "/work/b-final.mp4" }], upload_video: (a) => { if (a.videoId === "b") throw "network: x"; } });
  await resumeUploads();
  expect(w.count("upload:final")).toBe(2);
  expect(w.removed).toEqual(["/work/a-final.mp4"]);
});

it("reserves one free video at a time: a second reservation would close the first", async () => {
  let n = 0;
  const w = world({
    "/api/videos/reserve": () => {
      if (n++) throw 'http 409: {"error":"revise_first"}';
      return { videoId: VIDEO, isTrial: true };
    },
    "/api/videos/recipe": () => ({ recipe: {}, isTrial: true }),
    "/api/videos/status": () => ({ status: "ready" }),
  });
  await make(w, undefined, 3);
  // made first, only then the next one is asked for
  expect(w.calls.indexOf("/api/videos/recipe")).toBeLessThan(w.calls.lastIndexOf("/api/videos/reserve"));
  expect(w.count("/api/videos/reserve")).toBe(2);
});

it("quit while the finished video uploads: it stays on the disk for the next start, no refund", async () => {
  const w = world({ upload_video: (a) => (a.kind === "final" ? new Promise(() => {}) : undefined) });
  const abort = new AbortController();
  const done = runBatch(game, 1, abort.signal, (v) => w.ups.push(v));
  for (let i = 0; i < 2000 && !w.calls.includes("upload:final"); i++) await vi.advanceTimersByTimeAsync(100);
  abort.abort(QUIT);
  await vi.advanceTimersByTimeAsync(1000);
  await done;
  expect(w.count("/api/videos/refund")).toBe(0);
  expect(w.removed.length).toBeGreaterThan(0);
  expect(w.removed.filter((f) => f.includes("-final."))).toEqual([]);
});

it("a minimized Studio (UI on flat black all the way): no story is written, the credit comes back", async () => {
  const w = world({ gray_frame: () => Array(2304).fill(0) });
  expect(await make(w)).toMatchObject({ stage: "failed", error: BLIND });
  expect([w.count("/api/videos/recipe"), w.count("/api/videos/refund")]).toEqual([0, 1]);
  expect(w.count("studio_restore")).toBeGreaterThan(1);
  clean(w);
});
