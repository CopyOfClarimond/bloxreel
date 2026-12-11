import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { isDemo, publicEnv } from "@/lib/env";
import { limit } from "@/lib/ratelimit";
import { fail, killSwitch, unavailable } from "@/lib/server/guard";
import { ensureProfile, platformFromUrl, zernio } from "@/lib/server/oauth";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";

// A plain link from the Socials page: GET, signed-in cookie session, answers with a redirect to Zernio's connect page.
export async function GET(req: Request): Promise<Response> {
  const platform = platformFromUrl(req);
  if (!platform) return fail(404, "Unknown platform");
  if (["all", "signups"].includes(await killSwitch())) return fail(503, "Temporarily unavailable");
  if (isDemo) return redirect("/app/socials?connected=demo");

  const supabase = await createServerSupabase();
  const user = (await supabase?.auth.getUser())?.data.user;
  if (!user) return NextResponse.redirect(new URL("/login", publicEnv.NEXT_PUBLIC_SITE_URL));
  const zc = zernio();
  const db = createAdminSupabase();
  if (!zc || !db) return unavailable();

  const r = await limit("socialConnect", user.id);
  if (!r.ok) return fail(429, "Too many requests", undefined, { "Retry-After": String(r.retryAfterS) });

  try {
    const profileId = await ensureProfile(db, zc, user.id);
    const { authUrl } = await zc.createConnection({ platform, profileId, redirectUrl: `${publicEnv.NEXT_PUBLIC_SITE_URL}/api/social/${platform}/callback` });
    return NextResponse.redirect(authUrl);
  } catch (e) {
    Sentry.captureException(e);
    return NextResponse.redirect(new URL("/app/socials?error=connect_failed", publicEnv.NEXT_PUBLIC_SITE_URL));
  }
}
