/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ used: 0, paid: false, limit: vi.fn(async (..._a: unknown[]) => ({ ok: true, retryAfterS: 0 })), start: vi.fn(async () => ({ uploadId: "U", urls: [] })) }));
vi.mock("@/lib/env", () => ({ isDemo: false, serverEnv: () => ({}) }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/ratelimit", () => ({ limit: h.limit }));
vi.mock("@/lib/server/r2", () => ({ r2Configured: () => true, startMultipart: h.start }));
vi.mock("@/lib/server/kill", () => ({ killSwitch: async () => "none" }));
const U = "11111111-1111-4111-8111-111111111111", V = "22222222-2222-4222-8222-222222222222";
vi.mock("@/lib/server/device", () => ({ requireDevice: async () => ({ deviceId: "d", userId: U }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    rpc: async () => ({ data: h.used, error: null }),
    from: (t: string) => {
      const q: any = { select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, is: () => q, neq: () => q, update: () => q, then: (r: any) => Promise.resolve({ data: t === "credit_ledger" && !h.paid ? [] : [{ id: V }], error: null }).then(r) };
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
it("without a plan: 2 GB, or Starter's 5 GB for someone who paid before", async () => {
  h.limit.mockImplementation(async () => ({ ok: true, retryAfterS: 0 }));
  h.used = 3 * 1024 ** 3;
  const full = await start();
  expect(full.status).toBe(413);
  expect((await full.json()).error).toContain("Delete or reject");
  h.paid = true;
  expect((await start()).status).toBe(200);
});
