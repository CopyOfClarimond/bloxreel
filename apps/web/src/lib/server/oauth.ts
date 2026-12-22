import * as Sentry from "@sentry/nextjs";
import { createZernio, type ZernioAccount, type ZernioClient } from "@bloxreel/platforms";
import { socialSets, type SocialSet } from "@bloxreel/shared";
import { serverEnv } from "@/lib/env";
import { currentPlan } from "@/lib/server/plan";
import { freeSlots } from "@/lib/server/slots";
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
  const { data, error } = await db.from("profiles").select("zernio_profile_id").eq("id", userId).maybeSingle();
  if (error) throw new Error(`profiles read: ${error.message}`);
  if (data?.zernio_profile_id) return data.zernio_profile_id as string;
  // Idempotent on the Zernio side (key = user id), so two tabs get the same profile.
  const { id } = await zc.createProfile(userId);
  await db.from("profiles").update({ zernio_profile_id: id }).eq("id", userId).is("zernio_profile_id", null);
  return id;
}

export type Place = { platform: SocialPlatform; set: SocialSet };
type Known = { zernio_account_id: string | null; platform: string; platform_user_id: string; set_no: SocialSet; status: string };

/**
 * Which set every connected account belongs to: one account per platform and set, as many sets as the plan has. Active accounts keep their
 * place, also above the plan's sets after a downgrade. A new login goes where the user asked (`want`), else back to its old or the first
 * free place. Each account costs us money, so what finds no place (several login pages opened side by side, the same login twice) is dropped.
 */
export function placeAccounts(live: ZernioAccount[], known: Known[], sets: number, want?: Place): { keep: { a: ZernioAccount; set: SocialSet }[]; drop: ZernioAccount[] } {
  const rowOf = (a: ZernioAccount) => known.find((r) => r.zernio_account_id === a.id) ?? known.find((r) => r.platform === a.platform && r.platform_user_id === a.platformUserId);
  const isActive = (a: ZernioAccount) => rowOf(a)?.status === "active";
  const keep: { a: ZernioAccount; set: SocialSet }[] = [];
  const drop: ZernioAccount[] = [];
  const rank = (a: ZernioAccount) => (!isActive(a) ? 2 : rowOf(a)!.zernio_account_id === a.id ? 0 : 1);
  for (const a of [...live].sort((x, y) => rank(x) - rank(y))) {
    const same = keep.filter((k) => k.a.platform === a.platform);
    const old = rowOf(a)?.set_no;
    const places = isActive(a) ? [old ?? 1] : [want?.platform === a.platform ? want.set : undefined, old, 1 as const, 2 as const].filter((s) => s !== undefined && s <= sets);
    const set = same.some((k) => k.a.platformUserId === a.platformUserId) ? undefined : places.find((s) => !same.some((k) => k.set === s));
    if (set) keep.push({ a, set });
    else drop.push(a);
  }
  return { keep, drop };
}

/**
 * Mirror the user's Zernio accounts into social_accounts. Reads only server-fetched data, never the callback query.
 * Reconnected accounts put their needs_reconnect posts back in the schedule. Returns what is connected.
 */
export async function syncAccounts(db: Db, zc: ZernioClient, userId: string, profileId: string, want?: Place): Promise<Place[]> {
  const [all, rows, plan] = await Promise.all([
    zc.listAccounts(profileId).then((l) => l.filter((a) => isPlatform(a.platform))),
    db.from("social_accounts").select("zernio_account_id, platform, platform_user_id, set_no, status").eq("user_id", userId),
    currentPlan(db, userId),
  ]);
  if (rows.error) throw new Error(`social_accounts read: ${rows.error.message}`);
  const known = (rows.data ?? []) as Known[];
  const { keep, drop } = placeAccounts(all.filter((a) => a.status === "connected"), known, socialSets(plan), want);
  for (const a of drop) await zc.deleteAccount(a.id).catch((e) => Sentry.captureException(e)); // the daily job tries again
  // A row we still call active, in a place that another account has now: Zernio no longer has that account.
  const gone = known.filter((r) => r.status === "active" && r.zernio_account_id && !all.some((a) => a.id === r.zernio_account_id) && keep.some((k) => k.a.platform === r.platform && k.set === r.set_no));
  const dead = [...all.filter((a) => a.status === "disconnected").map((a) => a.id), ...gone.map((r) => r.zernio_account_id!)];
  if (dead.length) {
    const { error } = await db.from("social_accounts").update({ status: "needs_reconnect" }).eq("user_id", userId).in("zernio_account_id", dead);
    if (error) throw new Error(`social_accounts update: ${error.message}`);
  }
  if (!keep.length) return [];

  const { data, error } = await db
    .from("social_accounts")
    .upsert(
      keep.map(({ a, set }) => ({ user_id: userId, platform: a.platform, platform_user_id: a.platformUserId, zernio_account_id: a.id, handle: a.username.slice(0, 100) || null, status: "active", set_no: set, connected_at: new Date().toISOString() })),
      { onConflict: "user_id,platform,platform_user_id" },
    )
    .select("id, platform, set_no");
  if (error) throw new Error(`social_accounts upsert: ${error.message}`);
  await requeuePosts(db, userId, (data ?? []) as { id: string; platform: string; set_no: number }[]);
  return keep.map(({ a, set }) => ({ platform: a.platform, set }));
}

/** Posting needs a paid (or granted) video, and every connected account costs us money monthly: so connecting waits for that too. */
export async function mayConnect(db: Db, userId: string): Promise<boolean> {
  const { data, error } = await db.from("credit_ledger").select("id").eq("user_id", userId).is("grant_id", null).neq("bucket", "trial").limit(1);
  if (error) throw new Error(`credit_ledger read: ${error.message}`);
  return data.length > 0;
}

/** Posts that waited for a login go out again. Missed times get new free slots: two weeks of posts must not go out in one hour. */
async function requeuePosts(db: Db, userId: string, accounts: { id: string; platform: string; set_no: number }[]): Promise<void> {
  const sets = await db.from("game_post_settings").select("game_id, social_set").eq("user_id", userId);
  if (sets.error) throw new Error(`game sets read: ${sets.error.message}`);
  const setOf = new Map((sets.data ?? []).map((s) => [s.game_id as string, s.social_set as number]));
  const { data, error } = await db.from("posts").select("id, platform, slot_at, social_account_id, video_id, videos!inner(game_id)").eq("user_id", userId).eq("status", "needs_reconnect").order("slot_at");
  if (error) throw new Error(`posts read: ${error.message}`);
  const newSlot = new Map<string, number | undefined>(); // per video: its posts keep sharing one slot
  for (const p of data ?? []) {
    // A post without an account lost it through "disconnect"; a post of another, still dead account must not move to this one.
    const gameId = (p.videos as unknown as { game_id: string }).game_id;
    const acct = p.social_account_id ? accounts.find((a) => a.id === p.social_account_id) : accounts.find((a) => a.platform === p.platform && (a.set_no ?? 1) === (setOf.get(gameId) ?? 1));
    if (!acct) continue;
    let at = p.slot_at ? Date.parse(p.slot_at) : 0;
    if (at < Date.now()) {
      if (!newSlot.has(p.video_id)) newSlot.set(p.video_id, (await freeSlots(db, gameId, 1))[0]);
      at = newSlot.get(p.video_id) ?? Date.now();
    }
    const { error: e } = await db.from("posts")
      .update({ status: "scheduled", social_account_id: acct.id, slot_at: new Date(at).toISOString(), attempts: 0, last_error: null, updated_at: new Date().toISOString() })
      .eq("id", p.id).eq("status", "needs_reconnect");
    if (e) throw new Error(`posts requeue: ${e.message}`);
  }
}

// Disconnect at Zernio (purged at once; if that fails the daily job tries again), then delete the rows, their stats and what was learned from those. Returns how many accounts were removed.
export async function disconnectAccounts(db: Db, userId: string, platform?: SocialPlatform, accountId?: string): Promise<number> {
  let q = db.from("social_accounts").select("id, zernio_account_id").eq("user_id", userId);
  if (platform) q = q.eq("platform", platform);
  if (accountId) q = q.eq("id", accountId);
  const { data: rows, error } = await q;
  if (error) throw new Error(`social_accounts read: ${error.message}`);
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
  if (ids.length) {
    const { error } = await db.rpc("disconnect_socials", { p_user: userId, p_accounts: ids });
    if (error) throw new Error(`disconnect: ${error.message}`);
  }
  return ids.length;
}

// /api/social/<platform>/<action>
export function platformFromUrl(req: Request): SocialPlatform | null {
  const p = new URL(req.url).pathname.split("/")[3] ?? "";
  return isPlatform(p) ? p : null;
}
