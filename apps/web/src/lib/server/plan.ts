import { FREE, isDisposableEmail, isGameLocked, isPlanId, PLANS, type PlanId } from "@bloxreel/shared";
import type { createAdminSupabase } from "@/lib/supabase/admin";

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;

/** The plan whose limits (games, social sets) count now. Paused and past due keep theirs; null = free or ended. */
export async function currentPlan(db: Db, userId: string): Promise<PlanId | null> {
  const { data, error } = await db.from("subscriptions").select("plan").eq("user_id", userId).in("status", ["active", "past_due", "paused"])
    .order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`subscriptions read: ${error.message}`);
  return isPlanId(data?.plan) ? data.plan : null;
}

export const STORAGE_FULL = "Storage quota reached. Delete or reject waiting videos, or upgrade, to free up space.";

/** Would `bytes` more go over the plan's storage? Without a plan, someone who had a paid or granted video keeps Starter's room. */
export async function overStorage(db: Db, userId: string, bytes: number): Promise<boolean> {
  const plan = await currentPlan(db, userId);
  const { data: used, error } = await db.rpc("storage_used", { p_user: userId });
  if (error) throw new Error(`storage_used: ${error.message}`);
  let { storageGb }: { storageGb: number } = plan ? PLANS[plan] : FREE;
  if (!plan) {
    const paid = await db.from("credit_ledger").select("id").eq("user_id", userId).is("grant_id", null).neq("bucket", "trial").limit(1);
    if (paid.error) throw new Error(`credit_ledger read: ${paid.error.message}`);
    if (paid.data?.length) storageGb = PLANS.cheap.storageGb;
  }
  return Number(used ?? 0) + bytes > storageGb * 1024 ** 3;
}

/** Shown as is by the desktop app. */
export const GAME_LIMIT = "Your plan's game limit is reached, so this game can't film. Upgrade on the website to film it.";

/** Games over the plan's number (after a downgrade) stay visible but do not film. */
export async function mayFilm(db: Db, userId: string, gameId: string): Promise<boolean> {
  const [plan, games] = await Promise.all([
    currentPlan(db, userId),
    db.from("games").select("id").eq("user_id", userId).order("created_at").order("id"), // same order as the dashboard
  ]);
  if (games.error) throw new Error(`games read: ${games.error.message}`);
  return !isGameLocked(plan, games.data ?? [], gameId);
}

/** Free videos the account can still make. They are granted at the first filming, so before that the balance alone says 0. */
export function freeVideosLeft(a: { plan: PlanId | null; email: string; trialUsedAt: string | null; buckets: { bucket: string; remaining: number }[] }): number {
  if (a.trialUsedAt) return a.buckets.filter((b) => b.bucket === "trial").reduce((n, b) => n + b.remaining, 0);
  return a.plan || isDisposableEmail(a.email) || a.buckets.some((b) => b.remaining > 0) ? 0 : FREE.videos;
}
