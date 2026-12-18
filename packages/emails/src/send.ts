import type { Resend } from "resend";
import { render } from "@react-email/components";
import { isDisposableEmail } from "@bloxreel/shared";
import { TEMPLATES, type TemplateName, type TemplateProps } from "./templates";

export type SendResult =
  | { ok: true; id: string | null }
  | { ok: true; preview: { subject: string; html: string; text: string } }
  | { ok: false; reason: "invalid_email" | "disposable_email" | "guard_blocked" | "no_opt_out" | "send_failed"; detail?: string };

export type MailerOptions = {
  resend: Resend | null;
  from: string;
  replyTo?: string;
  /** Rate-limit hook: return false to block the send. */
  guard?: (to: string, template: TemplateName) => Promise<boolean>;
};

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/;

export function createMailer(o: MailerOptions) {
  return {
    async send<K extends TemplateName>(template: K, to: string, props: TemplateProps[K], opts: { idempotencyKey?: string } = {}): Promise<SendResult> {
      const addr = to.trim();
      if (addr.length > 254 || !EMAIL_RE.test(addr)) return { ok: false, reason: "invalid_email" };
      const t = TEMPLATES[template] as (typeof TEMPLATES)[TemplateName] & { subject: (p: unknown) => string; component: (p: unknown) => React.ReactElement };
      if (t.signup && isDisposableEmail(addr)) return { ok: false, reason: "disposable_email" };
      const { unsubscribeUrl } = props as { unsubscribeUrl?: string };
      if (o.resend && t.category === "marketing" && !(unsubscribeUrl && process.env.COMPANY_ADDRESS)) return { ok: false, reason: "no_opt_out", detail: "needs an unsubscribe link and COMPANY_ADDRESS" };
      if (o.guard && !(await o.guard(addr, template))) return { ok: false, reason: "guard_blocked" };

      const subject = t.subject(props);
      const el = t.component(props);
      const [html, text] = await Promise.all([render(el), render(el, { plainText: true })]);
      if (!o.resend) return { ok: true, preview: { subject, html, text } };

      const { data, error } = await o.resend.emails.send(
        { from: o.from, to: addr, subject, html, text, ...(o.replyTo ? { replyTo: o.replyTo } : {}), ...(unsubscribeUrl ? { headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}) },
        opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : undefined,
      );
      if (error) return { ok: false, reason: "send_failed", detail: error.message };
      return { ok: true, id: data?.id ?? null };
    },
  };
}
