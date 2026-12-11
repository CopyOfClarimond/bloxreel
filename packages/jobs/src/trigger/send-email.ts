import { task } from "@trigger.dev/sdk";
import { sendOnce } from "../logic/common";
import { deps } from "./deps";
import { IDS } from "./ids";

// Called by the web app (Paddle webhook, account delete, device approve). Only these kinds are allowed; the template props
// are built from `data` by toTemplateProps (src/email-props.ts), never taken raw from the caller.
// Scheduled mails (nudges, deletion warning, win-back) are sent by their own jobs, not through here.
export type SendEmailPayload =
  | { kind: "payment_failed" | "account_deleted"; userId: string; email?: string; ref?: string }
  | { kind: "new_sign_in"; userId: string; device: string; time: string; ref?: string };

export const sendEmailTask = task({
  id: IDS.sendEmail,
  retry: { maxAttempts: 4, factor: 2, minTimeoutInMs: 5_000, maxTimeoutInMs: 120_000, randomize: true },
  run: async (p: SendEmailPayload) => {
    const d = deps();
    const to = ("email" in p ? p.email : undefined) ?? (await d.db.getUser(p.userId))?.email;
    if (!to) return { sent: false, reason: "no address" };
    const data = p.kind === "new_sign_in" ? { device: p.device.slice(0, 60), time: p.time } : {};
    return { sent: await sendOnce(d, p.userId, to, p.kind, p.ref ?? p.kind, data) };
  },
});
