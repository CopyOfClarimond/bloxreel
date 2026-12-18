import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ update: vi.fn(), eq: vi.fn(), error: null as { message: string } | null }));
vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));
vi.mock("@/lib/env", () => ({ publicEnv: { NEXT_PUBLIC_SITE_URL: "https://x.test" } }));
vi.mock("@/lib/server/guard", () => ({ unavailable: () => new Response(null, { status: 503 }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({ from: () => ({ update: (p: unknown) => { h.update(p); return { eq: (...a: unknown[]) => { h.eq(...a); return { is: async () => ({ error: h.error }) }; } }; } }) }) }));
import { GET, POST } from "./route";

const T = "11111111-1111-4111-8111-111111111111";
const url = (t: string) => `https://x.test/api/unsubscribe?token=${encodeURIComponent(t)}`;
const post = (t: string, body = "") => POST(new Request(url(t), { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded" } }));
beforeEach(() => { h.update.mockReset(); h.eq.mockReset(); h.error = null; });

it("opening the link changes nothing (mail scanners open links)", () => {
  expect(GET(new Request(url(T))).headers.get("location")).toBe(`https://x.test/unsubscribe?token=${T}`);
  expect(GET(new Request(url("//evil.test"))).headers.get("location")).toBe("https://x.test/unsubscribe?error=1");
  expect(h.update).not.toHaveBeenCalled();
});
it("the button turns mail off for that token only; the mail app's one-click gets a plain 200", async () => {
  expect((await post(T)).headers.get("location")).toBe("https://x.test/unsubscribe?done=1");
  expect(h.eq).toHaveBeenCalledWith("email_token", T);
  const r = await post(T, "List-Unsubscribe=One-Click");
  expect([r.status, r.headers.get("location")]).toEqual([200, null]);
});
it("junk tokens never reach the database, and a failure is not reported as done", async () => {
  expect((await post("x' or 1=1", "List-Unsubscribe=One-Click")).status).toBe(400);
  expect(h.update).not.toHaveBeenCalled();
  h.error = { message: "down" };
  expect((await post(T, "List-Unsubscribe=One-Click")).status).toBe(500);
  expect((await post(T)).headers.get("location")).toBe("https://x.test/unsubscribe?error=1");
});
