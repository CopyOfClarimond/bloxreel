import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { socialSets } from "@bloxreel/shared";
import { isDemo, publicEnv } from "@/lib/env";
import { limit } from "@/lib/ratelimit";
import { fail, killSwitch } from "@/lib/server/guard";
import { isDeleted } from "@/lib/server/deleted";
import { currentPlan } from "@/lib/server/plan";
import { ensureProfile, mayConnect, platformFromUrl, zernio } from "@/lib/server/oauth";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";

const back = (error: string) => NextResponse.redirect(new URL(`/app/socials?error=${error}`, publicEnv.NEXT_PUBLIC_SITE_URL));

// A plain link from the Socials page: GET, signed-in cookie session, answers with a redirect to Zernio's connect page, or back to Socials with an error.
export async function GET(req: Request): Promise<Response> {
  const platform = platformFromUrl(req);
  if (!platform) return fail(404, "Unknown platform");
  if (["all", "signups"].includes(await killSwitch())) return back("paused");
  if (isDemo) return redirect("/app/socials?connected=demo");

  const supabase = await createServerSupabase();
  const user = (await supabase?.auth.getUser())?.data.user;
  if (!user) return NextResponse.redirect(new URL("/login", publicEnv.NEXT_PUBLIC_SITE_URL));
  const zc = zernio();
  const db = createAdminSupabase();
  if (!zc || !db) return back("unavailable");

  const r = await limit("socialConnect", user.id);
  if (!r.ok) return back("too_many");

  // Zernio charges per connected account and a set has one per platform: switching means disconnecting first, as the page says.
  const set = new URL(req.url).searchParams.get("set") === "2" ? 2 : 1;
  const { count, error } = await db.from("social_accounts").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("platform", platform).eq("set_no", set).eq("status", "active");
  if (error) return back("connect_failed");
  if (count) return back("already_connected");

  try {
    if (await isDeleted(user.id)) return back("unavailable");
    if (!(await mayConnect(db, user.id))) return back("needs_plan");
    if (set > socialSets(await currentPlan(db, user.id))) return back("needs_studio");
    const profileId = await ensureProfile(db, zc, user.id);
    const { authUrl } = await zc.createConnection({ platform, profileId, redirectUrl: `${publicEnv.NEXT_PUBLIC_SITE_URL}/api/social/${platform}/callback` });
    const res = NextResponse.redirect(authUrl);
    // Which set the login is for. Not in redirectUrl: Zernio adds its own query there.
    res.cookies.set("bx_set", String(set), { httpOnly: true, sameSite: "lax", secure: publicEnv.NEXT_PUBLIC_SITE_URL.startsWith("https:"), maxAge: 1800, path: "/api/social" });
    return res;
  } catch (e) {
    Sentry.captureException(e);
    return back("connect_failed");
  }
}
