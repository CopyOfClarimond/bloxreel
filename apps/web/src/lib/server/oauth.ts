import * as Sentry from "@sentry/nextjs";
import { createZernio, type ZernioClient } from "@bloxreel/platforms";
import { serverEnv } from "@/lib/env";
import type { createAdminSupabase } from "@/lib/supabase/admin";

// Social accounts connect through Zernio (PLAN.md Decisions). No OAuth, tokens or platform apps live here.
type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;

export const PLATFORMS = ["youtube", "tiktok", "instagram"] as const;
export type SocialPlatform = (typeof PLATFORMS)[number];
export const isPlatform = (p: string): p is SocialPlatform => (PLATFORMS as readonly string[]).includes(p);

/** null when ZERNIO_API_KEY is missing: callers answer with demo data or 503. */
export function zernio(): ZernioClient | null {
  const apiKey = serverEnv().ZERNIO_API_KEY;
  return apiKey ? createZernio({ apiKey }) : null;
}

/** One Zernio profile per user, created on first connect. */
export async function ensureProfile(db: Db, zc: ZernioClient, userId: string): Promise<string> {
  const { data } = await db.from("profiles").select("zernio_profile_id").eq("id", userId).maybeSingle();
  if (data?.zernio_profile_id) return data.zernio_profile_id as string;
  // Idempotent on the Zernio side (key = user id), so two tabs get the same profile.
  const { id } = await zc.createProfile(userId);
  await db.from("profiles").update({ zernio_profile_id: id }).eq("id", userId).is("zernio_profile_id", null);
  return id;
}

/**
 * Mirror the user's Zernio accounts into social_accounts. Reads only server-fetched data, never the callback query.
 * Reconnected accounts put their needs_reconnect posts back in the schedule. Returns how many accounts are connected.
 */
export async function syncAccounts(db: Db, zc: ZernioClient, userId: string, profileId: string): Promise<number> {
  const all = (await zc.listAccounts(profileId)).filter((a) => isPlatform(a.platform));
  const live = all.filter((a) => a.status === "connected");
  const dead = all.filter((a) => a.status === "disconnected").map((a) => a.id);
  if (dead.length) await db.from("social_accounts").update({ status: "needs_reconnect" }).eq("user_id", userId).in("zernio_account_id", dead);
  if (!live.length) return 0;

  const { data, error } = await db
    .from("social_accounts")
    .upsert(
      live.map((a) => ({ user_id: userId, platform: a.platform, platform_user_id: a.platformUserId, zernio_account_id: a.id, handle: a.username.slice(0, 100) || null, status: "active" })),
      { onConflict: "user_id,platform,platform_user_id" },
    )
    .select("id");
  if (error) throw new Error(`social_accounts upsert: ${error.message}`);
  const ids = (data ?? []).map((r) => r.id as string);
  if (ids.length) await db.from("posts").update({ status: "scheduled", last_error: null }).eq("user_id", userId).eq("status", "needs_reconnect").in("social_account_id", ids);
  return live.length;
}

// Disconnect at Zernio (best effort, purged at once) then delete the rows. Returns how many accounts were removed.
export async function disconnectAccounts(db: Db, userId: string, platform?: SocialPlatform, accountId?: string): Promise<number> {
  let q = db.from("social_accounts").select("id, zernio_account_id").eq("user_id", userId);
  if (platform) q = q.eq("platform", platform);
  if (accountId) q = q.eq("id", accountId);
  const { data: rows } = await q;
  const zc = zernio();
  for (const r of rows ?? []) {
    if (!zc || !r.zernio_account_id) continue;
    try {
      await zc.deleteAccount(r.zernio_account_id);
    } catch (e) {
      Sentry.captureException(e); // the user wants it gone either way; ops sees the orphan
    }
  }
  const ids = (rows ?? []).map((r) => r.id);
  if (ids.length) await db.from("social_accounts").delete().in("id", ids).eq("user_id", userId);
  return ids.length;
}

// /api/social/<platform>/<action>
export function platformFromUrl(req: Request): SocialPlatform | null {
  const p = new URL(req.url).pathname.split("/")[3] ?? "";
  return isPlatform(p) ? p : null;
}
