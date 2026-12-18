/* eslint-disable @typescript-eslint/no-explicit-any */
import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ ops: [] as string[] }));
vi.mock("@/lib/env", () => ({ isDemo: false }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u" } } }), signOut: async () => { h.ops.push("signOut"); return { error: null }; } } }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    from: (t: string) => {
      const q: any = { eq: (c: string, v: string) => { h.ops.push(`${t}.${c}=${v}`); return q; }, is: () => q, update: () => q, delete: () => { h.ops.push(`delete ${t}`); return q; }, then: (r: any) => Promise.resolve({ error: null }).then(r) };
      return q;
    },
  }),
}));
import { revokeDevice } from "./actions";

it("sign out everywhere also kills a code that is approved but not picked up yet", async () => {
  expect(await revokeDevice("all")).toEqual({ ok: true });
  expect(h.ops).toEqual(["delete device_codes", "device_codes.user_id=u", "devices.user_id=u", "signOut"]);
});
