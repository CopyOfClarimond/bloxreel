import * as Sentry from "@sentry/nextjs";
import { NextResponse } from "next/server";
import { encryptToken } from "@bloxreel/platforms";
import { publicEnv } from "@/lib/env";
import { unavailable } from "@/lib/server/guard";
import { cookieName, cookieOf, exchangeCode, keyRing, oauthConfigured, platformFromUrl, stateSecret, verifyState } from "@/lib/server/oauth";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";

const back = (qs: string) => NextResponse.redirect(new URL(`/app/socials?${qs}`, publicEnv.NEXT_PUBLIC_SITE_URL));

export async function GET(req: Request): Promise<Response> {
  const platform = platformFromUrl(req);
  if (!platform) return back("error=unknown_platform");
  try {
    const ring = keyRing();
    const db = createAdminSupabase();
    if (!ring || !db || !oauthConfigured(platform)) return unavailable();

    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const done = (qs: string) => {
      const res = back(qs);
      res.cookies.delete({ name: cookieName(platform), path: `/api/social/${platform}` });
      return res;
    };
    if (url.searchParams.get("error")) return done("error=denied");

    // State cookie binds platform + user + PKCE verifier; the query state must match it and the session user must be the same.
    const st = verifyState(cookieOf(req, cookieName(platform)), stateSecret());
    const user = (await (await createServerSupabase())?.auth.getUser())?.data.user;
    if (!code || !state || !st || st.state !== state || st.platform !== platform || !user || user.id !== st.userId) return done("error=bad_state");

    const ex = await exchangeCode(platform, code, st.verifier);
    const { error } = await db.from("social_accounts").upsert(
      {
        user_id: user.id,
        platform,
        platform_user_id: ex.platformUserId,
        handle: ex.handle?.slice(0, 100) ?? null,
        access_enc: encryptToken(ex.tokens.accessToken, ring),
        refresh_enc: ex.tokens.refreshToken ? encryptToken(ex.tokens.refreshToken, ring) : null,
        key_version: ring.current,
        expires_at: ex.tokens.expiresAt ? new Date(ex.tokens.expiresAt).toISOString() : null,
        scopes: ex.scopes,
        status: "active",
      },
      { onConflict: "user_id,platform,platform_user_id" },
    );
    if (error) throw new Error(`social_accounts upsert: ${error.message}`);
    await db.from("audit_log").insert({ user_id: user.id, action: "social_connect", meta: { platform } });
    return done(`connected=${platform}`);
  } catch (e) {
    Sentry.captureException(e);
    return back("error=connect_failed");
  }
}
