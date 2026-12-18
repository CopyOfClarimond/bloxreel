/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ limit: vi.fn(async (..._a: unknown[]) => ({ ok: true, retryAfterS: 0 })), start: vi.fn(async () => ({ uploadId: "U", urls: [] })) }));
vi.mock("@/lib/env", () => ({ isDemo: false, serverEnv: () => ({}) }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/ratelimit", () => ({ limit: h.limit }));
vi.mock("@/lib/server/r2", () => ({ r2Configured: () => true, startMultipart: h.start }));
vi.mock("@/lib/server/kill", () => ({ killSwitch: async () => "none" }));
const U = "11111111-1111-4111-8111-111111111111", V = "22222222-2222-4222-8222-222222222222";
vi.mock("@/lib/server/device", () => ({ requireDevice: async () => ({ deviceId: "d", userId: U }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    rpc: async () => ({ data: 0, error: null }),
    from: (t: string) => {
      const q: any = { select: () => q, eq: () => q, in: () => q, update: () => q, then: (r: any) => Promise.resolve({ data: [{ id: V }], error: null }).then(r) };
      q.maybeSingle = async () => ({ data: t === "videos" ? { id: V, status: "recording", is_trial: false } : { blocked_at: null, upload_strikes: 0 } });
      return q;
    },
  }),
}));
import { POST } from "./route";

const start = () => POST(new Request("http://x", { method: "POST", body: JSON.stringify({ videoId: V, kind: "clip", bytes: 25_000_000 }) }));
beforeEach(() => { h.limit.mockClear(); h.start.mockClear(); });

it("every started upload counts its megabytes, clips too", async () => {
  expect((await start()).status).toBe(200);
  expect(h.limit).toHaveBeenCalledWith("uploadMb", U, 25);
});
it("over the daily megabytes: no upload is opened", async () => {
  h.limit.mockImplementation(async (name) => ({ ok: name !== "uploadMb", retryAfterS: 9 }));
  expect((await start()).status).toBe(429);
  expect(h.start).not.toHaveBeenCalled();
});
