/* eslint-disable @typescript-eslint/no-explicit-any */
import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rpc: vi.fn(async () => ({ data: true, error: null })), in: [] as unknown[] }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ isDemo: false }));
vi.mock("@/lib/admin/guard", () => ({ requireAdmin: async () => ({ id: "admin" }) }));
vi.mock("@/lib/server/kill", () => ({ resetKillCache: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    rpc: h.rpc,
    from: (t: string) => {
      const q: any = {
        select: () => q, eq: () => q, or: () => q, neq: () => q, order: () => q, limit: () => q,
        in: (_: string, ids: unknown[]) => ((h.in = ids), q),
        insert: async () => ({}),
        maybeSingle: async () => ({ data: { id: "paid" } }),
        then: (r: any) => Promise.resolve({ data: t === "credit_ledger" ? [{ ref: "refund:old" }, { ref: "video:paid" }, { ref: "video:old" }] : [] }).then(r),
      };
      return q;
    },
  }),
}));
import { refundLastVideo } from "./actions";

it("refunds the newest video that cost a credit, not a newer free version", async () => {
  expect(await refundLastVideo({ userId: "u" })).toMatchObject({ ok: true });
  expect(h.in).toEqual(["paid"]);
  expect(h.rpc).toHaveBeenCalledWith("refund_video", { p_video: "paid" });
});
