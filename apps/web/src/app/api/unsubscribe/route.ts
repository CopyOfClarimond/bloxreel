import * as Sentry from "@sentry/nextjs";
import { NextResponse } from "next/server";
import { publicEnv } from "@/lib/env";
import { unavailable } from "@/lib/server/guard";
import { UUID_RE } from "@/lib/server/uploads";
import { createAdminSupabase } from "@/lib/supabase/admin";

// Turns off optional mail (OPTIONAL_MAIL in packages/jobs). The token in the link is the only key: no sign-in, no origin check,
// and it works while the kill switch is on. An unknown token gets the same answer as a real one.
const page = (qs: string) => NextResponse.redirect(new URL(`/unsubscribe?${qs}`, publicEnv.NEXT_PUBLIC_SITE_URL), 303);
const tokenOf = (req: Request) => new URL(req.url).searchParams.get("token") ?? "";

/** The link in the mail. Mail scanners open links, so this only asks; the button on the page does it. */
export function GET(req: Request): Response {
  const t = tokenOf(req);
  return page(UUID_RE.test(t) ? `token=${t}` : "error=1");
}

/** The page's button, and the mail app's own Unsubscribe button (RFC 8058, which must not be redirected). */
export async function POST(req: Request): Promise<Response> {
  const oneClick = (await req.text()).includes("List-Unsubscribe=One-Click");
  const t = tokenOf(req);
  const bad = (status: number) => (oneClick ? new Response(null, { status }) : page("error=1"));
  if (!UUID_RE.test(t)) return bad(400);
  const db = createAdminSupabase();
  if (!db) return unavailable();
  const { error } = await db.from("profiles").update({ emails_off_at: new Date().toISOString() }).eq("email_token", t).is("emails_off_at", null);
  if (error) {
    Sentry.captureMessage(`unsubscribe failed: ${error.message}`);
    return bad(500);
  }
  return oneClick ? new Response(null, { status: 200 }) : page("done=1");
}
