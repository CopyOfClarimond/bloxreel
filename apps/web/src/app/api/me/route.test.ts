/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ dev: { deviceId: "d", userId: "u" } as { deviceId: string; userId: string } | null, sub: null as { plan: string } | null }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/env", () => ({ isDemo: false, serverEnv: () => ({ KILL_SWITCH: "none" }) }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: true, retryAfterS: 0 }) }));
vi.mock("@/lib/server/device", () => ({ requireDevice: async () => h.dev }));
vi.mock("@/lib/server/kill", () => ({ killSwitch: async () => "none" }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    from: (t: string) => {
      const b: any = { select: () => b, eq: () => (t === "game_post_settings" ? Promise.resolve({ data: [{ game_id: "g1", per_day: 2, times: ["09:00", "18:00"] }] }) : b), in: () => b, order: () => (t === "games" ? Promise.resolve({ data: [{ id: "g1", name: "Game", place_id: "55", universe_id: 9 }, { id: "g2", name: "B", place_id: null, universe_id: "10" }] }) : b), limit: () => b };
      b.maybeSingle = async () => ({ data: t === "profiles" ? { email: "a@b.com" } : h.sub });
      return b;
    },
    rpc: async () => ({ data: [{ bucket: "plan", remaining: 4 }, { bucket: "pack", remaining: 3 }] }),
  }),
}));
import { POST } from "./route";

const req = () => new Request("http://x/api/me", { method: "POST", body: "{}" });

describe("POST /api/me", () => {
  it("exact contract shape", async () => {
    h.sub = { plan: "pro" };
    const r = await POST(req());
    expect(await r.json()).toEqual({
      email: "a@b.com", plan: "pro", credits: 7,
      games: [
        { id: "g1", name: "Game", placeId: 55, universeId: 9, perDay: 2, times: ["09:00", "18:00"] },
        { id: "g2", name: "B", placeId: null, universeId: 10, perDay: 1, times: ["18:00"] },
      ],
    });
  });
  it("plan null without a subscription", async () => {
    h.sub = null;
    expect((await (await POST(req())).json()).plan).toBeNull();
  });
  it("401 without a device", async () => {
    h.dev = null;
    expect((await POST(req())).status).toBe(401);
    h.dev = { deviceId: "d", userId: "u" };
  });
});
