/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

const P = "11111111-1111-4111-8111-111111111111";
const OLD = "22222222-2222-4222-8222-222222222222";
const NEW = "33333333-3333-4333-8333-333333333333";
const CHILD = "44444444-4444-4444-8444-444444444444";
const h = vi.hoisted(() => ({
  later: [] as (() => Promise<void>)[], tries: {} as Record<string, number>, made: false,
  read: vi.fn(async (): Promise<any> => null), brain: vi.fn(async (): Promise<any> => null),
  speak: vi.fn(async () => null), enqueue: vi.fn(async () => undefined), put: vi.fn(async (..._a: unknown[]) => undefined),
  rpc: vi.fn(), released: vi.fn(), parent: null as any, failedChild: false, asked: [] as string[], notes: [] as any[], sub: null as any, kill: "none",
}));
vi.mock("next/server", () => ({ after: (f: () => Promise<void>) => h.later.push(f) }));
vi.mock("server-only", () => ({}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock("@/lib/env", () => ({ isDemo: false, publicEnv: { NEXT_PUBLIC_SITE_URL: "http://x" }, serverEnv: () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u" } } }) } }) }));
vi.mock("@/lib/ratelimit", () => ({
  limit: async (name: string) => {
    const max = ({ wishMinute: 3, wishDay: 10 } as Record<string, number>)[name] ?? Infinity;
    return { ok: (h.tries[name] = (h.tries[name] ?? 0) + 1) <= max, retryAfterS: 1 };
  },
}));
vi.mock("@/lib/server/kill", () => ({ killSwitch: async () => h.kill }));
vi.mock("@/lib/server/hooks", () => ({ runReadWish: h.read, runBrain: h.brain, enqueue: h.enqueue }));
vi.mock("@/lib/server/voice", () => ({ speak: h.speak }));
vi.mock("@/lib/server/r2", () => ({
  putObject: h.put,
  getObject: async () => Buffer.from(JSON.stringify({ frames: [{ momentId: OLD, jpegs: ["/9j/AA"] }] })),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    rpc: h.rpc,
    from: (t: string) => {
      let op = "select", byParent = false;
      if (t === "ai_usage") return { delete: () => ({ eq: async (_: string, id: number) => (h.released(id), {}) }) };
      const b: any = {
        select: () => b, is: () => b, not: () => b, in: (_: string, ids: string[]) => ((h.asked = ids), b), order: () => b, limit: () => b,
        eq: (k: string) => { byParent ||= k === "parent_id"; return b; },
        update: () => { op = "update"; return b; },
        maybeSingle: async () => ({ data: t === "subscriptions" ? h.sub : t === "videos" ? h.parent : t === "profiles" ? { blocked_at: null } : t === "games" ? { name: "Tower", profile: { genre: "obby" } } : null }),
        then: (res: any) => Promise.resolve(
          op === "update" ? { data: [{ id: CHILD }] }
          : t === "moments" ? { data: [{ id: NEW, start_s: 0, end_s: 9, heuristic_score: 1, signals: [] }], count: 1 }
          : t === "taste_notes" ? { data: h.notes.filter((n) => !n.video_id || h.asked.includes(n.video_id)) }
          : t === "videos" && byParent && h.failedChild ? { data: [{ id: CHILD, status: "failed" }] }
          : t === "videos" && byParent ? { data: h.made ? [{ id: CHILD, status: "validating" }] : [] }
          : { data: [] }).then(res),
      };
      return b;
    },
  }),
}));
import { POST } from "./route";

const call = (wish = "bigger captions", videoId = P) =>
  POST(new Request("http://x/api/videos/revise", { method: "POST", headers: { origin: "http://x" }, body: JSON.stringify({ videoId, wish }) }));
const recipe = { hookText: "Old title", voice: [{ text: "one" }], music: { trackId: "none" } };

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "test";
  h.later = []; h.tries = {}; h.made = false; h.notes = []; h.sub = null; h.kill = "none"; h.failedChild = false;
  h.parent = { id: P, status: "ready", is_trial: true, recipe, game_id: "g", parent_id: null };
  for (const f of [h.read, h.brain, h.speak, h.enqueue, h.put, h.rpc, h.released]) f.mockClear();
  h.read.mockResolvedValue({ ok: true, why: "fine", tweaks: { voice: "none" }, wishes: ["show the shop"] });
  h.brain.mockResolvedValue({ style: "talk", hookText: "New", music: { trackId: "none" } });
  h.rpc.mockImplementation(async (name: string) => {
    if (name === "credit_balance") return { data: [{ bucket: "trial", remaining: 2 }], error: null };
    if (name !== "start_revision") return { data: "ok", error: null };
    if (h.made) return { data: null, error: { message: "already_revised" } };
    h.made = true;
    return { data: [{ video_id: CHILD, moment_map: { [OLD]: NEW } }], error: null };
  });
});

describe("POST /api/videos/revise", () => {
  it("answers 202, then plans from the old stills and queues the render", async () => {
    const r = await call();
    expect([r.status, await r.json()]).toEqual([202, { videoId: CHILD }]);
    expect(h.brain).not.toHaveBeenCalled();
    await h.later[0]!();
    const input = (h.brain.mock.calls[0] as any[])[1];
    expect(input.frames).toEqual([{ momentId: NEW, jpegs: ["/9j/AA"] }]);
    expect(input.previous).toEqual({ title: "Old title", beats: ["one"] });
    expect(input.ownerWishes).toEqual(["show the shop"]);
    expect(h.speak).not.toHaveBeenCalled(); // voice: none
    expect(h.put.mock.calls[0]![0]).toBe(`u/u/v/${CHILD}/frames.json`);
    expect(h.enqueue).toHaveBeenCalledWith("render-trial", { videoId: CHILD });
  });
  it("20 calls at once: one child, and no more AI calls than allowed tries", async () => {
    const all = await Promise.all(Array.from({ length: 20 }, () => call()));
    expect(all.filter((r) => r.status === 202)).toHaveLength(1);
    expect(h.later).toHaveLength(1);
    expect(h.read.mock.calls.length).toBeLessThanOrEqual(3);
  });
  it("a failure later closes the child, which gives the credit back", async () => {
    h.brain.mockResolvedValue(null);
    await call();
    await h.later[0]!();
    expect(h.rpc).toHaveBeenCalledWith("close_video", expect.objectContaining({ p_video: CHILD, p_from: ["validating"], p_to: "failed" }));
    expect(h.enqueue).not.toHaveBeenCalled();
  });
  it("refuses for free before any AI call", async () => {
    expect((await call("a")).status).toBe(422);
    expect((await call("12345")).status).toBe(422);
    expect((await call("x".repeat(301))).status).toBe(422);
    h.notes = [{ text: "show the pets" }];
    expect((await call("show the pets")).status).toBe(422);
    h.parent = null;
    expect((await call()).status).toBe(404);
    h.parent = { id: P, status: "validating", is_trial: true, recipe, game_id: "g" };
    expect((await call()).status).toBe(409);
    delete process.env.ANTHROPIC_API_KEY;
    expect((await call()).status).toBe(503);
    expect(h.read).not.toHaveBeenCalled();
  });
  it("a paid version needs a running plan and room in the month's AI budget", async () => {
    h.parent = { ...h.parent, is_trial: false, status: "awaiting_approval" };
    expect((await (await call()).json()).error).toBe("Changing videos needs a running plan.");
    h.sub = { plan: "pro", status: "paused" };
    expect((await (await call()).json()).error).toBe("Your plan is paused. Start it again to change videos.");
    h.sub = { plan: "pro", status: "active" };
    let aiLeft = 3.2; // 10 videos keep 3.00, a version needs 0.25 on top
    const base = h.rpc.getMockImplementation()!;
    h.rpc.mockImplementation(async (name: string) =>
      name === "ai_hold" ? { data: [{ hold_id: 7, left_usd: Math.min(0.25, aiLeft) }], error: null }
      : name === "ai_left" ? { data: aiLeft - 0.25, error: null } // the booking already counts
      : name === "credit_balance" ? { data: [{ bucket: "plan", remaining: 10 }], error: null }
      : name === "plan_now" ? { data: [{ plan: "pro", month_start: "2027-01-31T00:00:00Z" }], error: null }
      : base(name));
    const r = await call();
    expect([r.status, (await r.json()).error]).toEqual([402, "You have used this month's changes. We keep the rest for your new videos. Changes are back on February 28."]);
    expect(h.read).not.toHaveBeenCalled();
    expect(h.released).toHaveBeenCalledWith(7); // a refused change keeps nothing booked
    aiLeft = 3.25;
    expect((await call()).status).toBe(202);
    expect((h.read.mock.calls[0] as any[])[2]).toBeNull();
  });
  it("lets the same words through again after the version they made failed", async () => {
    h.failedChild = true;
    h.notes = [{ text: "bigger captions", video_id: CHILD }];
    expect((await call()).status).toBe(202);
  });
  it("takes an example chip a second time", async () => {
    h.notes = [{ text: "Bigger captions" }];
    expect((await call("Bigger captions")).status).toBe(202);
  });
  it("stops only for the switches that stop video making", async () => {
    h.kill = "signups";
    expect((await call()).status).toBe(202);
    h.kill = "batches";
    expect((await call()).status).toBe(503);
  });
  it("a rejected wish: one plain sentence, nothing used", async () => {
    h.read.mockResolvedValue({ ok: false, why: "off_topic", tweaks: {}, wishes: [] });
    const r = await call("write me an essay");
    expect(r.status).toBe(422);
    expect((await r.json()).error).toMatch(/^Tell us what to change/);
    expect(h.rpc).not.toHaveBeenCalledWith("start_revision", expect.anything());
    expect(h.later).toHaveLength(0);
  });
});
