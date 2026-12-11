/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseRecipe } from "@bloxreel/shared";

const V = "11111111-1111-4111-8111-111111111111";
const C1 = "22222222-2222-4222-8222-222222222222";
const h = vi.hoisted(() => ({
  demo: false,
  enqueue: vi.fn(async () => undefined),
  brain: vi.fn(async (): Promise<unknown> => ({ hook: "demo" })),
  video: null as any,
  moments: [] as any[],
  writes: [] as { table: string; patch: any }[],
  raced: false,
}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/env", () => ({ get isDemo() { return h.demo; }, serverEnv: () => ({ KILL_SWITCH: "" }) }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: true, retryAfterS: 0 }) }));
vi.mock("@/lib/server/device", () => ({ requireDevice: async () => ({ deviceId: "d", userId: "u" }) }));
vi.mock("@/lib/server/kill", () => ({ killSwitch: async () => "none" }));
vi.mock("@/lib/server/hooks", () => ({ enqueue: h.enqueue, runBrain: h.brain }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    from: (t: string) => {
      let op = "select";
      const b: any = {
        select: () => b, eq: () => b, is: () => b, not: () => b, in: () => b, order: () => b, limit: () => b,
        update: (patch: any) => { op = "update"; h.writes.push({ table: t, patch }); return b; },
        maybeSingle: async () => ({ data: t === "videos" ? h.video : t === "games" ? { name: "Tower", profile: {} } : null }),
        then: (res: any) => Promise.resolve(op === "update" ? { data: h.raced ? [] : [{ id: V }] } : { data: t === "moments" ? h.moments : [] }).then(res),
      };
      return b;
    },
  }),
}));
import { POST } from "./route";

const req = (b: unknown) => new Request("http://x/api/videos/recipe", { method: "POST", body: JSON.stringify(b) });
const video = (o: any = {}) => ({ id: V, status: "uploading", recipe: null, is_trial: false, has_ai: false, game_id: "g", type: "gameplay_highlight", ...o });

beforeEach(() => {
  h.demo = false; h.raced = false; h.writes = []; h.enqueue.mockClear(); h.brain.mockReset();
  h.brain.mockResolvedValue({ hook: "demo" });
  h.video = video(); h.moments = [{ id: C1, start_s: 0, end_s: 12, heuristic_score: 3, signals: [] }];
});

describe("POST /api/videos/recipe", () => {
  it("demo: valid recipe built from the clip ids", async () => {
    h.demo = true;
    const j = await (await POST(req({ videoId: V, clipIds: [C1] }))).json();
    expect(j.isTrial).toBe(false);
    expect(parseRecipe(j.recipe).shots[0]!.clipId).toBe(C1);
  });
  it("saves a fallback recipe when the brain returns nothing usable; paid video starts no render", async () => {
    const j = await (await POST(req({ videoId: V }))).json();
    expect(parseRecipe(j.recipe).shots[0]).toMatchObject({ clipId: C1, startS: 3, endS: 7 });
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
    expect(shots[0]!.clipId).toBe(h.moments[5].id);
    expect(shots.every((s) => s.endS - s.startS <= 4)).toBe(true);
  });
  it("uses the brain recipe when valid and its clips are this video's", async () => {
    const planned = parseRecipe({ ...(await (await POST(req({ videoId: V }))).json()).recipe, hookText: "Brain hook" });
    h.brain.mockResolvedValue([planned]);
    expect((await (await POST(req({ videoId: V }))).json()).recipe.hookText).toBe("Brain hook");
    expect((h.brain.mock.calls.at(-1) as unknown[])[3]).toEqual({ videoId: V });
  });
  it("trial: queues the server render once and marks validating", async () => {
    h.video = video({ is_trial: true });
    const j = await (await POST(req({ videoId: V }))).json();
    expect(j.isTrial).toBe(true);
    expect(h.enqueue).toHaveBeenCalledWith("render-trial", { videoId: V });
    expect(h.writes.some((w) => w.patch.status === "validating")).toBe(true);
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
    expect((await POST(req({ videoId: V }))).status).toBe(200);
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
