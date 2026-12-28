/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseRecipe } from "@bloxreel/shared";

const V = "11111111-1111-4111-8111-111111111111";
const C1 = "22222222-2222-4222-8222-222222222222";
const JPG = "/9j/4AAQSkZJRgABAQAAAQAB";
const h = vi.hoisted(() => ({
  demo: false,
  enqueue: vi.fn(async () => undefined),
  brain: vi.fn(async (): Promise<unknown> => null),
  speak: vi.fn(async (): Promise<unknown> => null),
  info: vi.fn(async (): Promise<unknown> => null),
  put: vi.fn(async (..._a: unknown[]) => undefined),
  game: null as any,
  rpc: vi.fn(async (): Promise<{ error: null; data?: number }> => ({ error: null })),
  video: null as any,
  moments: [] as any[],
  writes: [] as { table: string; patch: any }[],
  raced: false,
}));
vi.mock("server-only", () => ({}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/env", () => ({ get isDemo() { return h.demo; }, serverEnv: () => ({ KILL_SWITCH: "" }) }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: true, retryAfterS: 0 }) }));
vi.mock("@/lib/server/device", () => ({ requireDevice: async () => ({ deviceId: "d", userId: "u" }) }));
vi.mock("@/lib/server/r2", () => ({ putObject: h.put }));
vi.mock("@/lib/server/kill", () => ({ killSwitch: async () => "none" }));
vi.mock("@/lib/server/hooks", () => ({ enqueue: h.enqueue, runBrain: h.brain }));
vi.mock("@/lib/server/voice", () => ({ speak: h.speak, voiceFor: async (r: { voiceId?: string }) => (r.voiceId ? "bXAz" : undefined) }));
vi.mock("@/lib/server/recipe", async (orig) => ({ ...(await orig<object>()), fetchGameInfo: h.info }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    rpc: h.rpc,
    from: (t: string) => {
      let op = "select";
      const b: any = {
        select: () => b, eq: () => b, is: () => b, not: () => b, in: () => b, order: () => b, limit: () => b,
        update: (patch: any) => { op = "update"; h.writes.push({ table: t, patch }); return b; },
        maybeSingle: async () => ({ data: t === "videos" ? h.video : t === "games" ? h.game : null }),
        then: (res: any) => Promise.resolve(op === "update" ? { data: h.raced ? [] : [{ id: V }] } : { data: t === "moments" ? h.moments : [] }).then(res),
      };
      return b;
    },
  }),
}));
import { POST } from "./route";

const req = (b: unknown) => new Request("http://x/api/videos/recipe", { method: "POST", body: JSON.stringify(b) });
const video = (o: any = {}) => ({ id: V, status: "uploading", recipe: null, is_trial: false, game_id: "g", type: "gameplay_highlight", ...o });

beforeEach(() => {
  h.demo = false; h.raced = false; h.writes = []; h.enqueue.mockClear(); h.brain.mockReset();
  h.brain.mockResolvedValue(null); h.rpc.mockClear(); h.info.mockReset(); h.info.mockResolvedValue(null);
  h.game = { name: "Tower", profile: { genre: "obby" }, universe_id: 7 };
  h.video = video(); h.moments = [{ id: C1, start_s: 0, end_s: 12, heuristic_score: 3, signals: [] }];
});

describe("POST /api/videos/recipe", () => {
  it("a talk is recorded once; the PC gets the sound, a free video does not", async () => {
    h.speak.mockResolvedValue({ spoken: [{ durS: 2, words: [{ from: 0, to: 1 }] }], voiceId: "a" });
    h.brain.mockResolvedValue({ style: "talk", hookText: "x", music: { trackId: "none" } });
    const j = await (await POST(req({ videoId: V }))).json();
    expect(j).toMatchObject({ voice: "bXAz", recipe: { spoken: [{ durS: 2 }] } });
    expect(h.writes[0]!.patch.recipe.spoken).toHaveLength(1);
    h.video = video({ is_trial: true });
    h.brain.mockResolvedValue({ style: "talk", hookText: "x", music: { trackId: "none" } });
    expect((await (await POST(req({ videoId: V }))).json()).voice).toBeUndefined();
    h.speak.mockReset();
    h.video = video({ recipe: { style: "talk", spoken: [], voiceId: "a" } });
    expect((await (await POST(req({ videoId: V }))).json()).voice).toBe("bXAz");
    expect(h.speak).not.toHaveBeenCalled();
  });
  it("keeps the stills for later versions", async () => {
    await POST(req({ videoId: V, frames: [{ momentId: C1, jpegs: [JPG] }] }));
    expect(h.put.mock.calls[0]![0]).toBe(`u/u/v/${V}/frames.json`);
  });
  it("demo: valid recipe built from the clip ids", async () => {
    h.demo = true;
    const j = await (await POST(req({ videoId: V, clipIds: [C1] }))).json();
    expect(j.isTrial).toBe(false);
    expect(parseRecipe(j.recipe).shots[0]!.clipId).toBe(C1);
  });
  it("saves a fallback recipe when the brain has no story; paid video starts no render", async () => {
    const j = await (await POST(req({ videoId: V }))).json();
    expect(parseRecipe(j.recipe).shots[0]).toMatchObject({ clipId: C1 });
    expect(h.writes.find((w) => w.table === "videos")!.patch.recipe).toEqual(j.recipe);
    expect(j.isTrial).toBe(false);
    expect(h.enqueue).not.toHaveBeenCalled();
  });
  it("thrown brain: 200 with fallback spread across many clips", async () => {
    h.brain.mockRejectedValue(new Error("brain down"));
    h.moments = Array.from({ length: 12 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, start_s: 0, end_s: 8, heuristic_score: i === 5 ? 9 : 1, signals: [] }));
    const r = await POST(req({ videoId: V }));
    expect(r.status).toBe(200);
    const shots = parseRecipe((await r.json()).recipe).shots;
    expect(new Set(shots.map((s) => s.clipId)).size).toBeGreaterThanOrEqual(4);
    expect(shots.at(-1)!.clipId).toBe(h.moments[5].id);
  });
  it("passes a filmed plan on to the brain", async () => {
    const plan = { premise: "p", goal: "g", problem: "o", result: "r", turn: "t", facts: ["f"], shots: [{ what: "w", filmed: false }] };
    await POST(req({ videoId: V, plan }));
    expect((h.brain.mock.calls.at(-1) as any[])[1].storyPlan).toEqual({ ...plan, remake: "" });
  });
  it("a plan without a story: 422, nothing saved; without a plan the fallback stays", async () => {
    h.video = video({ is_trial: true });
    const plan = { premise: "p", goal: "g", problem: "o", result: "r", facts: [], shots: [] };
    for (const fails of [false, true]) {
      if (fails) h.brain.mockRejectedValueOnce(new Error("brain down"));
      const r = await POST(req({ videoId: V, plan }));
      expect(r.status).toBe(422);
      expect((await r.json()).error).toContain("credit is back");
    }
    expect(h.writes).toEqual([]);
    expect(h.enqueue).not.toHaveBeenCalled();
    expect((await POST(req({ videoId: V }))).status).toBe(200);
  });
  it("a plan with the month's AI money gone gets the plain edit; a day or video cap keeps the 422", async () => {
    const plan = { premise: "p", goal: "g", problem: "o", result: "r", facts: [], shots: [] };
    const refused = async (...a: any[]) => { a[4](); return null; };
    h.brain.mockImplementation(refused);
    h.rpc.mockResolvedValueOnce({ error: null, data: 5 });
    expect((await POST(req({ videoId: V, plan }))).status).toBe(422);
    h.brain.mockRejectedValueOnce(Object.assign(new Error("used up"), { kind: "budget" }));
    h.rpc.mockResolvedValueOnce({ error: null, data: 5 });
    expect((await POST(req({ videoId: V, plan }))).status).toBe(422);
    h.rpc.mockResolvedValueOnce({ error: null, data: 0.01 });
    expect((await POST(req({ videoId: V, plan }))).status).toBe(200);
    expect(h.rpc).toHaveBeenLastCalledWith("ai_left", expect.objectContaining({ p_user: "u" }));
    expect(h.writes.find((w) => w.table === "videos")!.patch.recipe).toBeTruthy();
  });
  it("uses the brain's recipe and gives it notes, frames in order and facts", async () => {
    const C2 = "33333333-3333-4333-8333-333333333333";
    h.moments = [{ id: C2, start_s: 0, end_s: 5, heuristic_score: 1, signals: [], note: "2.5s Wins: 0 -> 1" }, ...h.moments];
    const planned = { ...(await (await POST(req({ videoId: V }))).json()).recipe, hookText: "Brain premise" };
    h.brain.mockResolvedValue(planned);
    const body = { videoId: V, frames: [{ momentId: C1, jpegs: [JPG] }, { momentId: C2, jpegs: [JPG, JPG] }], facts: { stats: [{ name: "Wins", from: "0", to: 1 }], seconds: 60 } };
    expect((await (await POST(req(body))).json()).recipe.hookText).toBe("Brain premise");
    const [step, input, user, video] = h.brain.mock.calls.at(-1) as any[];
    expect([step, user, video]).toEqual(["plan", "u", V]);
    expect(input.moments.map((m: any) => m.id)).toEqual([C1, C2]);
    expect(input.moments[1].note).toBe("2.5s Wins: 0 -> 1");
    expect(input.frames).toHaveLength(2);
    expect(input.storyPlan).toBeUndefined();
    expect(input.facts).toEqual({ stats: [{ name: "Wins", from: "0", to: "1" }], seconds: 60 });
  });
  it("rejects bad frames before any AI call", async () => {
    const f = (o: object) => ({ videoId: V, frames: [{ momentId: C1, jpegs: [JPG], ...o }] });
    const bad = [f({ jpegs: ["iVBORw0KGgo="] }), f({ jpegs: ["/9j/" + "A".repeat(210_000)] }), f({ jpegs: [] }), f({ jpegs: [JPG, JPG, JPG, JPG] }), f({ jpegs: ["/9j/<script>"] }), f({ momentId: V }), { videoId: V, frames: Array(13).fill({ momentId: C1, jpegs: [JPG] }) }, { videoId: V, facts: { stats: [{ name: "x".repeat(41), from: "0", to: "1" }], seconds: 1 } }];
    for (const b of bad) expect((await POST(req(b))).status).toBe(400);
    expect((await POST(req({ videoId: V, pad: "x".repeat(3.6 * 1024 * 1024) }))).status).toBe(413);
    expect(h.brain).not.toHaveBeenCalled();
  });
  it("fills an empty game profile from Roblox once", async () => {
    h.game = { name: "Tower", profile: { contentSettings: { music: "chill" } }, universe_id: 7 };
    h.info.mockResolvedValue({ name: "Tower!", description: "Climb it", genre: "Obby" });
    const j = await (await POST(req({ videoId: V }))).json();
    expect(h.info).toHaveBeenCalledWith(7);
    expect(h.writes.find((w) => w.table === "games")!.patch.profile).toMatchObject({ description: "Climb it", genre: "Obby", contentSettings: { music: "chill" } });
    expect((h.brain.mock.calls.at(-1) as any[])[1].game).toMatchObject({ name: "Tower", description: "Climb it" });
    expect(j.recipe.music.trackId).toMatch(/^chill-/);
    h.info.mockClear(); h.game = { name: "Tower", profile: { description: "x" }, universe_id: 7 };
    await POST(req({ videoId: V }));
    expect(h.info).not.toHaveBeenCalled();
  });
  it("trial render that cannot be queued: video failed, credit back, honest error", async () => {
    h.video = video({ is_trial: true });
    h.enqueue.mockRejectedValueOnce(new Error("trigger down"));
    const r = await POST(req({ videoId: V }));
    expect(r.status).toBe(502);
    expect((await r.json()).error).toContain("credit is back");
    expect(h.rpc).toHaveBeenCalledWith("close_video", expect.objectContaining({ p_video: V, p_to: "failed", p_cap: null }));
  });
  it("refunded while the story was written: 409, nothing queued", async () => {
    h.video = video({ is_trial: true });
    h.raced = true; // the status filter matches no row
    expect((await POST(req({ videoId: V }))).status).toBe(409);
    expect(h.enqueue).not.toHaveBeenCalled();
  });
  it("trial: queues the server render once and marks validating", async () => {
    h.video = video({ is_trial: true });
    const j = await (await POST(req({ videoId: V }))).json();
    expect(j.isTrial).toBe(true);
    expect(h.enqueue).toHaveBeenCalledWith("render-trial", { videoId: V });
    const updates = h.writes.filter((w) => w.table === "videos");
    expect(updates).toHaveLength(1);
    expect(updates[0]!.patch).toMatchObject({ recipe: j.recipe, status: "validating" });
  });
  it("idempotent: an existing recipe is returned, nothing planned or queued", async () => {
    const saved = { version: 1, saved: true };
    h.video = video({ recipe: saved, is_trial: true });
    const j = await (await POST(req({ videoId: V }))).json();
    expect(j).toEqual({ recipe: saved, isTrial: true });
    expect(h.brain).not.toHaveBeenCalled();
    expect(h.enqueue).not.toHaveBeenCalled();
  });
  it("losing a write race does not queue a second render", async () => {
    h.video = video({ is_trial: true });
    h.raced = true;
    h.brain.mockImplementation(async () => { h.video = video({ is_trial: true, recipe: { winner: true } }); return null; }); // the other call saved first
    expect(await (await POST(req({ videoId: V }))).json()).toEqual({ recipe: { winner: true }, isTrial: true });
    expect(h.enqueue).not.toHaveBeenCalled();
  });
  it("404 for someone else's video, 409 when finished or without clips", async () => {
    h.video = null;
    expect((await POST(req({ videoId: V }))).status).toBe(404);
    h.video = video({ status: "ready" });
    expect((await POST(req({ videoId: V }))).status).toBe(409);
    h.video = video(); h.moments = [];
    expect((await POST(req({ videoId: V }))).status).toBe(409);
  });
});
