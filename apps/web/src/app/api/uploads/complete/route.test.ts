import { beforeEach, expect, it, vi } from "vitest";

const V = "11111111-1111-4111-8111-111111111111", C = "22222222-2222-4222-8222-222222222222", U = "33333333-3333-4333-8333-333333333333";
const h = vi.hoisted(() => ({ had: null as null | { clip_key: string }, gone: [] as string[] }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/env", () => ({ isDemo: false, serverEnv: () => ({}) }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: true, retryAfterS: 0 }) }));
vi.mock("@/lib/server/device", () => ({ requireDevice: async () => ({ deviceId: "d", userId: U }) }));
vi.mock("@/lib/server/kill", () => ({ killSwitch: async () => "none" }));
vi.mock("@/lib/server/hooks", () => ({ enqueue: vi.fn() }));
vi.mock("@/lib/server/r2", () => ({ r2Configured: () => true, completeMultipart: vi.fn(), headSize: async () => 5, deleteObject: async (k: string) => { h.gone.push(k); } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    rpc: async () => ({ error: null }),
    from: (t: string) => {
      const b = { select: () => b, eq: () => b, insert: async () => ({ error: t === "moments" ? { code: "23505" } : null }), maybeSingle: async () => ({ data: t === "videos" ? { id: V, status: "uploading", is_trial: false } : h.had, error: null }) };
      return b;
    },
  }),
}));
import { uploadKey } from "@/lib/server/uploads";
import { POST } from "./route";

const key = uploadKey(U, V, "clip");
const send = async () => (await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ videoId: V, key, uploadId: "up", bytes: 5, parts: [{ partNumber: 1, etag: "e" }], clip: { id: C, startS: 0, endS: 3 } }) }))).status;
beforeEach(() => { h.gone = []; });

it("the same clip sent twice is fine; another file under a used clip id is thrown away", async () => {
  h.had = { clip_key: key };
  expect(await send()).toBe(200);
  expect(h.gone).toEqual([]);
  h.had = { clip_key: "other" };
  expect(await send()).toBe(409);
  expect(h.gone).toEqual([key]);
});
