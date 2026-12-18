import * as Sentry from "@sentry/nextjs";
import { createMailer } from "@bloxreel/emails";
import { Resend } from "resend";
import { z } from "zod";
import { DOWNLOAD_URL } from "@/components/onboarding/mock";
import { route } from "@/lib/api";
import { isDemo, publicEnv } from "@/lib/env";
import { BRAND } from "@/lib/site";
import { createServerSupabase } from "@/lib/supabase/server";

const fail = (status: number, error: string) => Response.json({ error }, { status });

// Mails the installer link to the signed-in user's own address. An address in the body is ignored: this must not mail strangers.
export const POST = route({
  schema: z.object({}),
  limit: "downloadLink",
  auth: "user",
  handler: async () => {
    if (isDemo) return Response.json({ ok: true, demo: true });
    const key = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM;
    const email = (await (await createServerSupabase())?.auth.getUser())?.data.user?.email;
    if (!key || !from || !email) return fail(503, "Email isn't switched on yet. Copy the link instead.");

    const site = publicEnv.NEXT_PUBLIC_SITE_URL;
    const r = await createMailer({ resend: new Resend(key), from }).send("download_link", email, {
      windowsUrl: site + DOWNLOAD_URL,
      companyName: process.env.COMPANY_NAME || BRAND,
      companyAddress: process.env.COMPANY_ADDRESS || new URL(site).host,
    });
    if (r.ok) return Response.json({ ok: true });
    Sentry.captureMessage(`download link email failed: ${r.reason}`);
    return fail(502, "We couldn't send the email. Copy the link instead.");
  },
});
