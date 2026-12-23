/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ brain: vi.fn(), demo: false, steps: 0, video: null as any }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/env", () => ({ get isDemo() { return h.demo; }, serverEnv: () => ({ KILL_SWITCH: "" }) }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: true, retryAfterS: 0 }) }));
vi.mock("@/lib/server/device", () => ({ requireDevice: async () => ({ deviceId: "d", userId: "u" }) }));
vi.mock("@/lib/server/kill", () => ({ killSwitch: async () => "none" }));
vi.mock("@/lib/server/hooks", () => ({ runBrain: h.brain }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    from: () => {
      const b: any = { select: () => b, eq: () => b, insert: () => b, maybeSingle: async () => ({ data: h.video }), then: (r: any) => Promise.resolve({ count: h.steps }).then(r) };
      return b;
    },
  }),
}));
import { POST } from "./route";

const V = "11111111-1111-4111-8111-111111111111";
// Exactly what apps/desktop/src/pipeline.ts sends.
const state = {
  position: [1, 2, 3], nearby: [{ name: "Chest", kind: "prompt", distance: 12 }], buttons: ["throw"], stats: [{ n: "Wins", v: "0" }],
  lastActions: ["explore"], moments: 0, elapsedS: 3,
};
const post = async (b: unknown) => { const r = await POST(new Request("http://x", { method: "POST", body: JSON.stringify(b) })); return { status: r.status, json: await r.json() }; };

beforeEach(() => { h.brain.mockReset(); h.demo = false; h.steps = 0; h.video = { id: V, status: "recording" }; });

describe("POST /api/agent/step", () => {
  it("returns the action and the plan, and passes the old plan on", async () => {
    h.brain.mockResolvedValue({ action: { kind: "press", target: "throw" }, plan: "Reach 10 wins" });
    const r = await post({ videoId: V, plan: "old", state });
    expect(r).toEqual({ status: 200, json: { result: { kind: "press", target: "throw" }, plan: "Reach 10 wins" } });
    expect(h.brain).toHaveBeenCalledWith("director", { plan: "old", state }, "u", V);
  });
  it("null result, never a wait: demo, no key or no budget, brain error, step limit", async () => {
    const auto = { status: 200, json: { result: null } };
    h.demo = true;
    expect(await post({ videoId: V, state })).toEqual(auto);
    h.demo = false;
    h.brain.mockResolvedValue(null);
    expect(await post({ videoId: V, state })).toEqual(auto);
    h.brain.mockRejectedValue(new Error("down"));
    expect(await post({ videoId: V, state })).toEqual(auto);
    h.brain.mockClear();
    h.steps = 61; // this call included
    expect(await post({ videoId: V, state })).toEqual(auto);
    expect(h.brain).not.toHaveBeenCalled();
  });
  it("takes 12 stats (the Director sends up to 10), not 13", async () => {
    h.brain.mockResolvedValue(null);
    const stats = (n: number) => Array.from({ length: n }, (_, i) => ({ n: `s${i}`, v: i }));
    expect((await post({ videoId: V, state: { ...state, stats: stats(12) } })).status).toBe(200);
    expect((await post({ videoId: V, state: { ...state, stats: stats(13) } })).status).toBe(400);
  });
  it("older clients without buttons and stats still work", async () => {
    h.brain.mockResolvedValue(null);
    const { buttons: _b, stats: _s, ...old } = state;
    expect((await post({ videoId: V, state: old })).status).toBe(200);
    expect(h.brain.mock.calls[0]![1].state).toMatchObject({ buttons: [], stats: [] });
  });
  it("400 on bad input, 404 and 409 on the wrong video", async () => {
    for (const bad of [{}, { state: { ...state, nearby: "x" } }, { state: { ...state, buttons: Array(9).fill("a") } }, { state: { ...state, buttons: ["x".repeat(61)] } }, { state, plan: "x".repeat(301) }]) {
      expect((await post({ videoId: V, ...bad })).status).toBe(400);
    }
    h.video = { id: V, status: "ready" };
    expect((await post({ videoId: V, state })).status).toBe(409);
    h.video = null;
    expect((await post({ videoId: V, state })).status).toBe(404);
    expect(h.brain).not.toHaveBeenCalled();
  });
});
