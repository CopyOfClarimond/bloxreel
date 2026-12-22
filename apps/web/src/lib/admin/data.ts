import { killSwitch } from "@/lib/server/kill";
import "server-only";
import { connection } from "next/server";
import { PLANS } from "@bloxreel/shared";
import { isDemo, serverEnv } from "@/lib/env";
import { createAdminSupabase } from "@/lib/supabase/admin";
import {
  mockFailedPosts, mockKill, mockSpendByHour, mockUsers, mockVideosToday, SPEND_ALERT,
  type AdminUserRow, type FailedPost, type KillState, type Plan, type Platform, type Status,
} from "./mock";

// Demo mode (no Supabase keys) returns the seeded mock data. Real mode reads with the service role,
// which is why every caller sits behind requireAdmin().
// shortcut: rows are pulled and summed in JS (capped); move to SQL views/rpc when the tables pass ~20k rows.
const db = () => (isDemo ? null : createAdminSupabase());
const CAP = 20000;
const PLATFORM_LABEL: Record<string, Platform> = { tiktok: "TikTok", youtube: "YouTube Shorts", instagram: "Instagram Reels" };
const dayStart = () => new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");

// Supabase silently returns at most 1000 rows per request, whatever .limit() says. Order by id so pages do not overlap.
async function paged<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; from < CAP; from += 1000) {
    const { data } = await page(from, from + 999);
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < 1000) break;
  }
  return rows;
}

export async function getUsers(): Promise<AdminUserRow[]> {
  const sb = db();
  if (!sb) return mockUsers;
  const monthStart = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [profiles, subs, vids, usage] = await Promise.all([
    sb.from("profiles").select("id,email,created_at,blocked_at,upload_strikes").order("created_at", { ascending: false }).limit(2000),
    sb.from("subscriptions").select("user_id,plan,status,billing_interval").in("status", ["active", "past_due", "paused"]),
    paged((a, b) => sb.from("videos").select("user_id").not("status", "in", "(failed,refunded,rejected)").gte("created_at", monthStart).order("id").range(a, b)),
    paged((a, b) => sb.from("ai_usage").select("user_id,cost_usd").gte("created_at", monthStart).order("id").range(a, b)),
  ]);
  const subOf = new Map((subs.data ?? []).map((s) => [s.user_id as string, s]));
  const count = new Map<string, number>();
  for (const v of vids) count.set(v.user_id, (count.get(v.user_id) ?? 0) + 1);
  const spend = new Map<string, number>();
  for (const u of usage) spend.set(u.user_id, (spend.get(u.user_id) ?? 0) + Number(u.cost_usd));
  const monthly = (s?: { plan: string | null; status: string; billing_interval: string | null }) => {
    if (!s || s.status === "paused" || !s.plan) return 0;
    const p = PLANS[s.plan as keyof typeof PLANS];
    return s.billing_interval === "year" ? p.priceYearlyUsd / 12 : p.priceMonthlyUsd;
  };
  return (profiles.data ?? []).map((p) => {
    const s = subOf.get(p.id);
    const status: Status = p.blocked_at ? "blocked" : s?.status === "past_due" ? "past_due" : "active";
    return {
      id: p.id, email: p.email, plan: (s?.plan ?? "none") as Plan, mrr: monthly(s), videos: count.get(p.id) ?? 0,
      spend: Math.round((spend.get(p.id) ?? 0) * 100) / 100, status, joined: String(p.created_at).slice(0, 10), strikes: p.upload_strikes,
    };
  });
}

export async function getFailedPosts(limit = 100): Promise<FailedPost[]> {
  const sb = db();
  if (!sb) return mockFailedPosts.slice(0, limit);
  const { data } = await sb.from("posts").select("id,platform,user_id,last_error,updated_at").in("status", ["failed", "needs_reconnect"]).order("updated_at", { ascending: false }).limit(limit);
  const ids = [...new Set((data ?? []).map((p) => p.user_id))];
  const { data: users } = ids.length ? await sb.from("profiles").select("id,email").in("id", ids) : { data: [] };
  const email = new Map((users ?? []).map((u) => [u.id, u.email as string]));
  return (data ?? []).map((p) => ({
    id: p.id, platform: PLATFORM_LABEL[p.platform] ?? "TikTok", user: email.get(p.user_id) ?? "unknown",
    error: p.last_error ?? "Unknown error", time: new Date(p.updated_at).toISOString(),
  }));
}

export type Overview = {
  users: AdminUserRow[];
  failed: FailedPost[];
  spendByHour: number[];
  videosToday: number;
  spendAlert: number;
  kill: KillState;
  /** The stop was set by the spend check, so it ends at 00:00 UTC. */
  killBySpend: boolean;
  /** Pro and Studio AI intros that were not made in the last 7 days; those videos went out without one. */
  introFails: { id: string; error: string; time: string }[];
};

export async function getOverview(): Promise<Overview> {
  await connection(); // admin data is per-request; killSwitch reads Date.now()
  const sb = db();
  const k = await killSwitch();
  const kill: KillState = k === "none" ? "off" : k;
  if (!sb) return { users: mockUsers, failed: mockFailedPosts, spendByHour: mockSpendByHour, videosToday: mockVideosToday, spendAlert: SPEND_ALERT, kill: isDemo ? mockKill : kill, killBySpend: false, introFails: [] };
  const since = dayStart();
  const [users, failed, usage, today, intros, stop] = await Promise.all([
    getUsers(),
    getFailedPosts(5),
    paged((a, b) => sb.from("ai_usage").select("cost_usd,created_at").gte("created_at", since.toISOString()).order("id").range(a, b)),
    sb.from("videos").select("id", { count: "exact", head: true }).gte("created_at", since.toISOString()),
    sb.from("ai_jobs").select("id,error,created_at").in("status", ["failed", "nsfw"]).gte("created_at", new Date(Date.now() - 7 * 86_400_000).toISOString()).order("created_at", { ascending: false }).limit(5),
    sb.from("app_settings").select("reason").eq("key", "kill_switch").maybeSingle(),
  ]);
  const spendByHour = Array<number>(24).fill(0);
  for (const u of usage) spendByHour[new Date(u.created_at).getUTCHours()] += Number(u.cost_usd);
  return {
    users, failed, spendByHour: spendByHour.map((v) => Math.round(v * 100) / 100), videosToday: today.count ?? 0,
    spendAlert: Number(process.env.AI_DAILY_ALERT_USD) || SPEND_ALERT, kill,
    killBySpend: kill === "batches" && String(stop.data?.reason).startsWith("daily AI spend "),
    introFails: (intros.data ?? []).map((j) => ({ id: j.id, error: j.error ?? "Unknown error", time: new Date(j.created_at).toISOString() })),
  };
}
