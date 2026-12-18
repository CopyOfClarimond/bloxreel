import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ kill: "none", ok: true, zernio: true, active: 0, paid: true, plan: "pro" as string | null }));
vi.mock("@/lib/server/plan", () => ({ currentPlan: async () => h.plan }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/env", () => ({ isDemo: false, publicEnv: { NEXT_PUBLIC_SITE_URL: "https://x.test" } }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: h.ok, retryAfterS: 9 }) }));
vi.mock("@/lib/server/guard", () => ({ fail: (s: number) => new Response(null, { status: s }), killSwitch: async () => h.kill }));
vi.mock("@/lib/server/oauth", () => ({
  platformFromUrl: () => "tiktok", mayConnect: async () => h.paid, ensureProfile: async () => "prof",
  zernio: () => (h.zernio ? { createConnection: async () => ({ authUrl: "https://zernio.test/go" }) } : null),
}));
vi.mock("@/lib/server/deleted", () => ({ isDeleted: async () => false }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({ from: () => {
    const q = { select: () => q, eq: () => q, then: (r: (v: unknown) => unknown) => Promise.resolve({ count: h.active, error: null }).then(r) };
    return q;
  } }),
}));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u" } } }) } }) }));
import { GET } from "./route";

const get = (q = "") => GET(new Request(`https://x.test/api/social/tiktok/connect${q}`));
const go = async (q = "") => (await get(q)).headers.get("location");
beforeEach(() => Object.assign(h, { kill: "none", ok: true, zernio: true, active: 0, paid: true, plan: "pro" }));

it("always redirects: it is opened as a page, so JSON would be a dead end", async () => {
  expect(await go()).toBe("https://zernio.test/go");
  h.ok = false;
  expect(await go()).toBe("https://x.test/app/socials?error=too_many");
  h.zernio = false;
  expect(await go()).toBe("https://x.test/app/socials?error=unavailable");
  h.kill = "signups";
  expect(await go()).toBe("https://x.test/app/socials?error=paused");
});
it("needs a plan first: an account costs us money and posting needs a plan anyway", async () => {
  h.paid = false;
  expect(await go()).toBe("https://x.test/app/socials?error=needs_plan");
});
it("the second set needs Studio, and the login remembers which set it is for", async () => {
  expect(await go("?set=2")).toBe("https://x.test/app/socials?error=needs_studio");
  h.plan = "studio";
  const r = await get("?set=2");
  expect(r.headers.get("location")).toBe("https://zernio.test/go");
  expect(r.headers.get("set-cookie")).toMatch(/^bx_set=2;.*HttpOnly/i);
  expect((await get()).headers.get("set-cookie")).toMatch(/^bx_set=1;/);
});
it("one account per platform and set: every extra one is billed to us each month", async () => {
  h.active = 1;
  expect(await go()).toBe("https://x.test/app/socials?error=already_connected");
});
