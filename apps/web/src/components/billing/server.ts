import "server-only";
import { PLANS, postsPerDay, type PlanId } from "@bloxreel/shared";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { isDemo, serverEnv } from "@/lib/env";
import { addMonth, planPrices, yearlyLocked } from "@/lib/server/paddle";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import type { BillingData, CheckoutCfg } from "./mock";

async function user() {
  await connection(); // session checks read the clock, which a prerender may not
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
  const plans = planPrices();
  return {
    token, env: e.PADDLE_ENV, userId: u.id, email: u.email,
    prices: {
      ...plans,
      packs: { pack10: e.PADDLE_PRICE_PACK10, pack30: e.PADDLE_PRICE_PACK30, pack90: e.PADDLE_PRICE_PACK90 },
    },
  };
}

const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" }) : "-");

/** A running subscription (paused and past due count: they can be brought back). */
export async function hasPlan(): Promise<boolean> {
  const u = isDemo ? null : await user();
  if (!u) return false;
  const { data, error } = await u.sb.from("subscriptions").select("id").in("status", ["active", "past_due", "paused"]).limit(1);
  if (error) throw new Error("subscription read failed");
  return data.length > 0;
}

/** null = demo (the view falls back to sample data). People who never paid go to /app/upgrade. */
export async function getBilling(): Promise<{ data: BillingData; checkout: CheckoutCfg | null } | null> {
  if (isDemo) return null;
  const u = await user();
  const admin = createAdminSupabase();
  if (!u) redirect("/login?next=/app/billing");
  if (!admin) throw new Error("billing needs the service key"); // never show the sample data to a real user
  const [subs, settings, bal, prof, grants] = await Promise.all([
    u.sb.from("subscriptions").select("plan,billing_interval,status,cancel_at_period_end,current_period_end,resumes_at").in("status", ["active", "past_due", "paused"]).order("cancel_at_period_end").order("updated_at", { ascending: false }).limit(1),
    u.sb.from("game_post_settings").select("per_day"),
    admin.rpc("credit_balance", { p_user: u.id }),
    admin.from("profiles").select("paddle_customer_id, adult_confirmed_at").eq("id", u.id).maybeSingle(),
    u.sb.from("credit_ledger").select("delta").eq("bucket", "plan").is("grant_id", null).gt("expires_at", new Date().toISOString()),
  ]);
  if (subs.error || settings.error || bal.error || prof.error || grants.error) throw new Error("billing read failed"); // a failed read is not "no plan"
  const sub = subs.data[0];
  const buckets = (bal.data ?? []) as { bucket: string; remaining: number }[];
  const left = (b: string) => buckets.filter((x) => x.bucket === b).reduce((n, x) => n + x.remaining, 0);
  // Packs left or past invoices: the page still has something for them.
  if (!sub && !left("pack") && !prof.data?.paddle_customer_id) redirect("/app/upgrade");
  const plan = sub ? ((sub.plan ?? "cheap") as PlanId) : null;
  // What really arrived this month: after a switch in the middle of it that is not the plan's full number.
  const planTotal = plan ? grants.data.reduce((n, g) => n + g.delta, 0) || PLANS[plan].videosPerMonth : 0;
  const end = sub?.current_period_end ? new Date(sub.current_period_end).toISOString() : null;
  const resumeIn = (n: number) => fmt(end && addMonth(end, n));
  return {
    checkout: await getCheckoutCfg(),
    data: {
      plan, renews: fmt((sub?.status === "paused" ? sub.resumes_at : end) ?? null), resumes: sub?.resumes_at ? fmt(sub.resumes_at) : null,
      resumeIn: [resumeIn(1), resumeIn(2), resumeIn(3)], planTotal, yearly: sub?.billing_interval === "year",
      state: sub?.cancel_at_period_end ? "ending" : sub?.status === "past_due" || sub?.status === "paused" ? sub.status : sub?.resumes_at ? "pausing" : "active",
      planUsed: Math.min(planTotal, Math.max(0, planTotal - left("plan"))),
      packVideos: left("pack"),
      noDown: sub?.billing_interval === "year" && yearlyLocked(end),
      adult: !!prof.data?.adult_confirmed_at,
      postsPerDay: Math.max(1, (settings.data ?? []).reduce((n, s) => n + Math.min(s.per_day, postsPerDay(plan)), 0)),
    },
  };
}

