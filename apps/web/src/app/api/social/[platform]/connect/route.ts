import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { isDemo, publicEnv } from "@/lib/env";
import { limit } from "@/lib/ratelimit";
import { fail, killSwitch, unavailable } from "@/lib/server/guard";
import { authorizeUrl, cookieName, keyRing, newState, oauthConfigured, platformFromUrl, signState, stateSecret } from "@/lib/server/oauth";
import { createServerSupabase } from "@/lib/supabase/server";

// A plain link from the Socials page: GET, signed-in cookie session, answers with a redirect to the platform.
export async function GET(req: Request): Promise<Response> {
  const platform = platformFromUrl(req);
  if (!platform) return fail(404, "Unknown platform");
  if (["all", "signups"].includes(await killSwitch())) return fail(503, "Temporarily unavailable");
  if (isDemo) return redirect("/app/socials?connected=demo");

  const supabase = await createServerSupabase();
  const user = (await supabase?.auth.getUser())?.data.user;
  if (!user) return NextResponse.redirect(new URL("/login", publicEnv.NEXT_PUBLIC_SITE_URL));
  if (!oauthConfigured(platform) || !keyRing()) return unavailable();

  const r = await limit("socialConnect", user.id);
  if (!r.ok) return fail(429, "Too many requests", undefined, { "Retry-After": String(r.retryAfterS) });

  const st = newState(platform, user.id);
  const res = NextResponse.redirect(authorizeUrl(platform, st));
  // Lax so the cookie comes back on the platform's top-level redirect to our callback.
  res.cookies.set(cookieName(platform), signState(st, stateSecret()), {
    httpOnly: true,
    secure: new URL(publicEnv.NEXT_PUBLIC_SITE_URL).protocol === "https:",
    sameSite: "lax",
    path: `/api/social/${platform}`,
    maxAge: 600,
  });
  return res;
}
