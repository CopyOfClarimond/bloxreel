/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ deletedAt: null as string | null, signOut: vi.fn(async () => ({})) }));
vi.mock("@/lib/api", () => ({ hashId: (s: string) => s }));
vi.mock("@/lib/env", () => ({
  isDemo: false,
  publicEnv: { NEXT_PUBLIC_SITE_URL: "http://x", NEXT_PUBLIC_SUPABASE_URL: "http://s", NEXT_PUBLIC_SUPABASE_ANON_KEY: "k" },
  features: { supabase: true },
}));
vi.mock("@/lib/server/hooks", () => ({ enqueue: vi.fn() }));
vi.mock("@/lib/safeNext", () => ({ NEXT_COOKIE: "bx_next", safeNext: () => "/app" }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    from: (t: string) => {
      const b: any = {
        select: () => b, eq: () => b, update: () => b,
        maybeSingle: async () => ({ data: t === "profiles" ? { deleted_at: h.deletedAt } : { id: "d", user_id: "u", install_id_hash: "inst", revoked_at: null } }),
        then: (r: any) => Promise.resolve({}).then(r),
      };
      return b;
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: async () => ({
    auth: { exchangeCodeForSession: async () => ({ error: null }), getUser: async () => ({ data: { user: { id: "u" } } }), signOut: h.signOut },
  }),
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: "u" } } }), signOut: h.signOut } }),
}));

import { NextRequest } from "next/server";
import { requireDevice } from "./device";
import { GET } from "@/app/auth/callback/route";
import { proxy } from "@/proxy";

beforeEach(() => { h.deletedAt = null; h.signOut.mockClear(); });

const devReq = () => new Request("http://x/api", { headers: { authorization: `Bearer ${"t".repeat(30)}`, "x-install-id": "inst" } });

describe("deleted accounts are locked out", () => {
  it("device token: ok normally, rejected once deleted", async () => {
    expect(await requireDevice(devReq())).toEqual({ deviceId: "d", userId: "u" });
    h.deletedAt = "2026-12-01";
    expect(await requireDevice(devReq())).toBeNull();
  });
  it("auth callback: signs out and sends to the deleted notice", async () => {
    const go = () => GET(new NextRequest("http://x/auth/callback?code=abc"));
    expect((await go()).headers.get("location")).toBe("http://x/app");
    h.deletedAt = "2026-12-01";
    const r = await go();
    expect(r.headers.get("location")).toBe("http://x/login?error=deleted");
    expect(h.signOut).toHaveBeenCalledOnce();
  });
  it("app session (proxy): deleted user is signed out and redirected", async () => {
    const go = () => proxy(new NextRequest("http://x/app/videos"));
    expect((await go()).headers.get("location")).toBeNull();
    h.deletedAt = "2026-12-01";
    const r = await go();
    expect(r.headers.get("location")).toBe("http://x/login?error=deleted");
    expect(h.signOut).toHaveBeenCalledOnce();
  });
});
