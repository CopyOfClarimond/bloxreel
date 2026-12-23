import * as Sentry from "@sentry/nextjs";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { publicEnv } from "@/lib/env";
import { limit } from "@/lib/ratelimit";
import { unavailable } from "@/lib/server/guard";
import { ensureProfile, platformFromUrl, syncAccounts, zernio } from "@/lib/server/oauth";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";

const back = (qs: string) => NextResponse.redirect(new URL(`/app/socials?${qs}`, publicEnv.NEXT_PUBLIC_SITE_URL));

// Zernio sends the user back here after the platform login. The query is not trusted: we re-read the user's accounts from Zernio.
// verify: https://docs.zernio.com/guides/connecting-accounts.md (return params: connected, accountId, username, or error)
export async function GET(req: Request): Promise<Response> {
  const platform = platformFromUrl(req);
  if (!platform) return back("error=unknown_platform");
  try {
    const zc = zernio();
    const db = createAdminSupabase();
    if (!zc || !db) return unavailable();
    if (new URL(req.url).searchParams.get("error")) return back("error=denied");

    const user = (await (await createServerSupabase())?.auth.getUser())?.data.user;
    if (!user) return NextResponse.redirect(new URL("/login", publicEnv.NEXT_PUBLIC_SITE_URL));

    if (!(await limit("socialConnect", user.id)).ok) return back("error=failed");

    const set = (await cookies()).get("bx_set")?.value === "2" ? 2 : 1; // set by the connect route; the plan is checked again in syncAccounts
    const connected = await syncAccounts(db, zc, user.id, await ensureProfile(db, zc, user.id), { platform, set });
    await db.from("audit_log").insert({ user_id: user.id, action: "social_connect", meta: { platform, connected } });
    // This platform, not "any": a refused TikTok login with YouTube connected used to say "TikTok connected".
    const mine = connected.filter((c) => c.platform === platform);
    if (mine.some((c) => c.set === set)) return back(`connected=${platform}&set=${set}`);
    // The browser was still logged in to the account of the other set.
    return back(mine.length ? "error=same_account" : "error=connect_failed");
  } catch (e) {
    Sentry.captureException(e);
    return back("error=connect_failed");
  }
}
