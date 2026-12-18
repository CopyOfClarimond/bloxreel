import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock("resend", () => ({ Resend: class { emails = { send: h.send }; } }));
vi.mock("@/lib/env", () => ({ isDemo: false, features: {}, publicEnv: { NEXT_PUBLIC_SITE_URL: "http://x" }, serverEnv: () => ({}) }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: true, retryAfterS: 0 }) }));
vi.mock("@/lib/server/kill", () => ({ killSwitch: async () => "none" }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u", email: "me@studio.com" } } }) } }) }));
import { POST } from "./route";

const call = () => POST(new Request("http://x/api", { method: "POST", headers: { origin: "http://x" }, body: JSON.stringify({ email: "victim@other.com" }) }));

describe("POST /api/send-download-link", () => {
  beforeEach(() => {
    vi.stubEnv("RESEND_API_KEY", "k");
    vi.stubEnv("EMAIL_FROM", "a@b.com");
    h.send.mockReset();
  });
  it("mails only the signed-in user, never the address in the body", async () => {
    h.send.mockResolvedValue({ data: { id: "1" }, error: null });
    expect((await call()).status).toBe(200);
    expect(h.send).toHaveBeenCalledOnce();
    expect(h.send.mock.calls[0][0]).toMatchObject({ to: "me@studio.com" });
    expect(h.send.mock.calls[0][0].html).toContain("http://x/download/BloxReel-Setup.exe");
  });
  it("says so when it can't send", async () => {
    h.send.mockResolvedValue({ data: null, error: { message: "domain not verified" } });
    const bad = await call();
    expect(bad.status).toBe(502);
    expect(JSON.stringify(await bad.json())).not.toContain("domain");
    vi.stubEnv("RESEND_API_KEY", "");
    expect((await call()).status).toBe(503);
  });
});
