/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ enqueue: vi.fn(async () => undefined), rows: [{ id: "c1", device_name: "Alex's PC" }] as { id: string; device_name: string }[], patch: null as unknown }));
vi.mock("@/lib/env", () => ({ isDemo: false, publicEnv: { NEXT_PUBLIC_SITE_URL: "http://x" } }));
vi.mock("@/lib/api", () => ({ hashId: (s: string) => s }));
vi.mock("@/lib/server/hooks", () => ({ enqueue: h.enqueue }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    from: (t: string) => {
      const b: any = {
        update: (p: unknown) => { h.patch = p; return b; },
        eq: () => b, is: () => b, gt: () => b,
        select: async () => ({ data: h.rows }),
        insert: async () => ({ error: null }),
      };
      return t === "device_codes" ? b : { insert: async () => ({ error: null }) };
    },
  }),
}));
import { decideDeviceCode } from "./device";

beforeEach(() => { h.enqueue.mockClear(); h.rows = [{ id: "c1", device_name: "Alex's PC" }]; });

describe("decideDeviceCode", () => {
  it("approve links the device and queues the 'was this you' email", async () => {
    expect(await decideDeviceCode("u1", "abcd-efgh", true)).toEqual({ ok: true });
    expect(h.patch).toMatchObject({ user_id: "u1" });
    expect(h.enqueue).toHaveBeenCalledWith("send-email", expect.objectContaining({ kind: "new_sign_in", userId: "u1", device: "Alex's PC", ref: "ABCD-EFGH" }));
  });
  it("deny writes denied_at and sends nothing", async () => {
    expect(await decideDeviceCode("u1", "ABCD-EFGH", false)).toEqual({ ok: true });
    expect(h.patch).toHaveProperty("denied_at");
    expect(h.enqueue).not.toHaveBeenCalled();
  });
  it("unknown, expired or already decided code is invalid", async () => {
    h.rows = [];
    expect(await decideDeviceCode("u1", "ABCD-EFGH", true)).toEqual({ ok: false, error: "invalid" });
    expect(await decideDeviceCode("u1", "bad", true)).toEqual({ ok: false, error: "invalid" });
    expect(h.enqueue).not.toHaveBeenCalled();
  });
});
