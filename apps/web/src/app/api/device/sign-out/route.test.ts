import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ calls: [] as unknown[][], dev: null as null | { deviceId: string; userId: string } }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/env", () => ({ isDemo: false, serverEnv: () => ({}) }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: true, retryAfterS: 0 }) }));
vi.mock("@/lib/server/device", () => ({ requireDevice: async () => h.dev }));
vi.mock("@/lib/server/kill", () => ({ killSwitch: async () => "none" }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({ from: (t: string) => ({ update: (p: object) => ({ eq: (c: string, id: string) => ({ is: async () => { h.calls.push([t, Object.keys(p), c, id]); return { error: null }; } }) }) }) }),
}));
import { POST } from "./route";

const req = () => new Request("http://x/api/device/sign-out", { method: "POST", body: "{}" });

it("ends only the token that was sent, and needs one", async () => {
  expect((await POST(req())).status).toBe(401);
  h.dev = { deviceId: "d1", userId: "u1" };
  expect((await POST(req())).status).toBe(200);
  expect(h.calls).toEqual([["devices", ["revoked_at"], "id", "d1"]]);
});
