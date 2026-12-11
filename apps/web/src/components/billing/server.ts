import "server-only";
import { PLANS, type PlanId } from "@bloxreel/shared";
import { redirect } from "next/navigation";
import { isDemo, serverEnv } from "@/lib/env";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import type { BillingData, CheckoutCfg } from "./mock";

async function user() {
  const sb = await createServerSupabase();
  const { data } = (await sb?.auth.getUser()) ?? { data: { user: null } };
  return sb && data.user ? { sb, id: data.user.id, email: data.user.email ?? "" } : null;
}

/** null in demo mode or when the Paddle client token / user is missing: the page then keeps its demo behaviour. */
export async function getCheckoutCfg(): Promise<CheckoutCfg | null> {
  const token = process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN;
  if (isDemo || !token) return null;
  const u = await user();
  if (!u) return null;
  const e = serverEnv();
  return {
    token, env: e.PADDLE_ENV, userId: u.id, email: u.email,
    prices: {
      cheap: { monthly: e.PADDLE_PRICE_CHEAP_MONTHLY, yearly: e.PADDLE_PRICE_CHEAP_YEARLY },
      pro: { monthly: e.PADDLE_PRICE_PRO_MONTHLY, yearly: e.PADDLE_PRICE_PRO_YEARLY },
      packs: { pack10: e.PADDLE_PRICE_PACK10, pack30: e.PADDLE_PRICE_PACK30, pack90: e.PADDLE_PRICE_PACK90 },
    },
  };
}

const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" }) : "-");

/** null = demo (the view falls back to sample data). Visitors with no subscription go to /app/upgrade. */
export async function getBilling(): Promise<{ data: BillingData; checkout: CheckoutCfg | null } | null> {
  if (isDemo) return null;
  const u = await user();
  const admin = createAdminSupabase();
  if (!u || !admin) return null;
  const [subs, settings, bal] = await Promise.all([
    u.sb.from("subscriptions").select("plan,current_period_end").in("status", ["active", "past_due", "paused"]).order("updated_at", { ascending: false }).limit(1),
    u.sb.from("game_post_settings").select("per_day"),
    admin.rpc("credit_balance", { p_user: u.id }),
  ]);
  const sub = subs.data?.[0];
  if (!sub) redirect("/app/upgrade");
  const plan = sub.plan as PlanId;
  const buckets = (bal.data ?? []) as { bucket: string; remaining: number }[];
  const left = (b: string) => buckets.filter((x) => x.bucket === b).reduce((n, x) => n + x.remaining, 0);
  const planTotal = PLANS[plan].videosPerMonth;
  return {
    checkout: await getCheckoutCfg(),
    data: {
      plan, renews: fmt(sub.current_period_end), planTotal,
      planUsed: Math.min(planTotal, Math.max(0, planTotal - left("plan"))),
      packVideos: left("pack"),
      postsPerDay: Math.max(1, (settings.data ?? []).reduce((n, s) => n + s.per_day, 0)),
    },
  };
}

