import { describe, expect, it, vi } from "vitest";
import { render } from "@react-email/components";
import { TEMPLATES, SAMPLE_PROPS, createMailer, supabaseOtpTemplate, type TemplateName } from "../src";

const KEY: Record<TemplateName, string> = {
  sign_in_code: "482916", download_link: "Download for Windows", free_video_ready: "Your free video is ready",
  batch_ready: "waiting for approval", runway_low: "Dec 18", reconnect_needed: "Reconnect TikTok",
  post_failed: "YouTube", renewal_reminder: "Cancel online", payment_failed: "Update card",
  weekly_report: "12,840", spend_alert: "$41.50", cancel_failed: "could not be cancelled", account_deleted: "account is deleted",
  activation_nudge: "Install the desktop app", deletion_warning: "Dec 20", win_back: "still here", new_sign_in: "Was this you?",
};
const names = Object.keys(TEMPLATES) as TemplateName[];

describe("templates", () => {
  it.each(names)("%s renders clean", async (n) => {
    const t = TEMPLATES[n] as { subject: (p: unknown) => string; component: (p: unknown) => React.ReactElement };
    const html = await render(t.component(SAMPLE_PROPS[n]));
    expect(html).toContain(KEY[n]);
    expect(html).not.toMatch(/undefined|NaN|\{\{/);
    expect(t.subject(SAMPLE_PROPS[n]).length).toBeLessThanOrEqual(70);
  });
  it("activation nudge covers both steps", async () => {
    const t = TEMPLATES.activation_nudge;
    const p = { ...SAMPLE_PROPS.activation_nudge, step: "first_video" as const, hours: 24 as const };
    expect(await render(t.component(p))).toContain("first video");
    expect(t.subject(p)).toContain("first");
  });
  it("supabase template has the token", () => expect(supabaseOtpTemplate).toContain("{{ .Token }}"));
});

describe("send", () => {
  const p = SAMPLE_PROPS.sign_in_code;
  it("refuses invalid and disposable (sign-up templates only)", async () => {
    const m = createMailer({ resend: null, from: "a@b.co" });
    expect(await m.send("sign_in_code", "nope", p)).toEqual({ ok: false, reason: "invalid_email" });
    expect(await m.send("sign_in_code", "x@mailinator.com", p)).toEqual({ ok: false, reason: "disposable_email" });
    expect((await m.send("batch_ready", "x@mailinator.com", SAMPLE_PROPS.batch_ready)).ok).toBe(true);
  });
  it("guard false -> not sent", async () => {
    const send = vi.fn();
    const m = createMailer({ resend: { emails: { send } } as never, from: "a@b.co", guard: async () => false });
    expect(await m.send("sign_in_code", "a@gmail.com", p)).toEqual({ ok: false, reason: "guard_blocked" });
    expect(send).not.toHaveBeenCalled();
  });
  it("marketing mail needs a postal address and an opt-out", async () => {
    const send = vi.fn().mockResolvedValue({ data: { id: "e1" }, error: null });
    const m = createMailer({ resend: { emails: { send } } as never, from: "a@b.co" });
    const unsubscribeUrl = "https://x.test/api/unsubscribe?token=t1";
    vi.stubEnv("COMPANY_ADDRESS", "1 Test St");
    expect(await m.send("win_back", "a@gmail.com", SAMPLE_PROPS.win_back)).toMatchObject({ ok: false, reason: "no_opt_out" });
    expect(send).not.toHaveBeenCalled();
    // Every optional mail: the link in the text, and the headers behind the mail app's own button (RFC 8058).
    for (const t of ["win_back", "weekly_report", "activation_nudge", "runway_low"] as const) {
      expect((await m.send(t, "a@gmail.com", { ...SAMPLE_PROPS[t], unsubscribeUrl } as never)).ok).toBe(true);
      expect(send.mock.lastCall![0]).toMatchObject({ html: expect.stringContaining(unsubscribeUrl), headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });
    }
    await m.send("payment_failed", "a@gmail.com", SAMPLE_PROPS.payment_failed);
    expect(send.mock.lastCall![0]).not.toHaveProperty("headers");
    vi.unstubAllEnvs();
  });
  it("dev mode returns preview; real send passes idempotency key", async () => {
    const r = await createMailer({ resend: null, from: "a@b.co" }).send("sign_in_code", "a@gmail.com", p);
    expect(r).toMatchObject({ ok: true, preview: { html: expect.stringContaining("482916") } });
    const send = vi.fn().mockResolvedValue({ data: { id: "e1" }, error: null });
    const m = createMailer({ resend: { emails: { send } } as never, from: "a@b.co" });
    expect(await m.send("sign_in_code", "a@gmail.com", p, { idempotencyKey: "k1" })).toEqual({ ok: true, id: "e1" });
    expect(send.mock.calls[0][1]).toEqual({ idempotencyKey: "k1" });
  });
});
