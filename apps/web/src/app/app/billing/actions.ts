"use server";

import { isPlanId, PLAN_IDS, PLANS } from "@bloxreel/shared";
import { z } from "zod";
import { isDemo } from "@/lib/env";
import { limit } from "@/lib/ratelimit";
import { addMonth, paddleClient, priceFor } from "@/lib/server/paddle";
import { planBlocked, PRO_REFUSED } from "@/lib/server/pro";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";

const reason = z.enum(["busy", "expensive", "views", "feature", "other"]);

const cancelSchema = z.object({
  reason: reason.optional(),
  note: z.string().max(300).optional(),
});
const pauseSchema = z.object({ months: z.union([z.literal(1), z.literal(2), z.literal(3)]) });
const planSchema = z.object({ plan: z.enum(PLAN_IDS) });
const packSchema = z.object({ packId: z.enum(["pack10", "pack30", "pack90"]) });

type Result = { ok: true } | { ok: false; error: string };
const bad: Result = { ok: false, error: "Invalid request" };
const down: { ok: false; error: string } = { ok: false, error: "Billing isn't available right now. Try again soon." };

// Signed-in user + their current Paddle subscription. Plan state itself only changes via Paddle webhooks.
async function mine() {
  const sb = await createServerSupabase();
  const { data } = (await sb?.auth.getUser()) ?? { data: { user: null } };
  const db = createAdminSupabase();
  const paddle = paddleClient();
  if (!sb || !data.user || !db || !paddle) return null;
  const { data: sub } = await db
    .from("subscriptions").select("paddle_subscription_id,plan,billing_interval,status,current_period_end,resumes_at")
    .eq("user_id", data.user.id).in("status", ["active", "past_due", "paused"]).order("updated_at", { ascending: false }).limit(1).maybeSingle();
  return { id: data.user.id, db, paddle, sub };
}

// Runs a Paddle call for the user's subscription; rate limited, and no Paddle error text reaches the client.
async function withSub(work: (c: NonNullable<Awaited<ReturnType<typeof mine>>>, subId: string, plan: string, interval: string) => Promise<void>): Promise<Result> {
  const c = await mine();
  if (!c) return down;
  if (!(await limit("billing", c.id)).ok) return { ok: false, error: "Too many requests. Try again later." };
  if (!c.sub) return { ok: false, error: "No active plan" };
  try {
    await work(c, c.sub.paddle_subscription_id, c.sub.plan ?? "", c.sub.billing_interval ?? "month");
    return { ok: true };
  } catch {
    return down;
  }
}

export async function cancelPlan(input: unknown): Promise<Result> {
  const p = cancelSchema.safeParse(input);
  if (!p.success) return bad;
  if (isDemo) return { ok: true };
  return withSub(async (c, subId) => {
    const paused = c.sub!.status === "paused";
    // Paddle keeps one planned change: a pause that has not started yet goes first. A paused plan can only be cancelled at once.
    if (c.sub!.resumes_at && !paused) await c.paddle.subscriptions.update(subId, { scheduledChange: null });
    await c.paddle.subscriptions.cancel(subId, { effectiveFrom: paused ? "immediately" : "next_billing_period" });
    await c.db.from("audit_log").insert({ user_id: c.id, action: "billing.cancel", meta: p.data });
  });
}

export async function pausePlan(input: unknown): Promise<Result> {
  const p = pauseSchema.safeParse(input);
  if (!p.success) return bad;
  if (isDemo) return { ok: true };
  return withSub(async (c, subId) => {
    const end = c.sub!.current_period_end;
    if (!end || c.sub!.status === "paused") throw new Error("nothing to pause");
    // From the renewal date, as the page shows (getBilling uses the same sum): the pause itself starts there.
    await c.paddle.subscriptions.pause(subId, { effectiveFrom: "next_billing_period", resumeAt: addMonth(new Date(end).toISOString(), p.data.months) });
    await c.db.from("audit_log").insert({ user_id: c.id, action: "billing.pause", meta: p.data });
  });
}

export async function changePlan(input: unknown): Promise<Result> {
  const p = planSchema.safeParse(input);
  if (!p.success) return bad;
  if (isDemo) return { ok: true };
  if (planBlocked(p.data.plan)) return { ok: false, error: PRO_REFUSED };
  return withSub(async (c, subId, plan, interval) => {
    const priceId = priceFor(p.data.plan, interval === "year" ? "yearly" : "monthly");
    if (!priceId) throw new Error("price not configured");
    // Bigger: pay the difference for the days left now, the webhook adds the extra videos. Smaller: nothing is charged or paid back, this
    // month's videos stay. With money back, someone could use a big plan's videos and switch down the same day.
    const up = !isPlanId(plan) || PLANS[p.data.plan].priceMonthlyUsd > PLANS[plan].priceMonthlyUsd;
    await c.paddle.subscriptions.update(subId, { items: [{ priceId, quantity: 1 }], prorationBillingMode: up ? "prorated_immediately" : "do_not_bill" });
    await c.db.from("audit_log").insert({ user_id: c.id, action: "billing.change_plan", meta: p.data });
  });
}

/** Validates and rate-limits; the browser then opens the Paddle overlay for the pack price (see BillingView). */
export async function buyPack(input: unknown): Promise<Result> {
  const p = packSchema.safeParse(input);
  if (!p.success) return bad;
  if (isDemo) return { ok: true };
  const c = await mine();
  if (!c) return down;
  return (await limit("billing", c.id)).ok ? { ok: true } : { ok: false, error: "Too many requests. Try again later." };
}

export async function sendFeedback(input: unknown): Promise<Result> {
  const p = cancelSchema.safeParse(input);
  if (!p.success) return bad;
  if (isDemo) return { ok: true };
  const c = await mine();
  if (!c) return down;
  if (!(await limit("billing", c.id)).ok) return { ok: false, error: "Too many requests. Try again later." };
  await c.db.from("audit_log").insert({ user_id: c.id, action: "billing.feedback", meta: p.data });
  return { ok: true };
}

/** Customer portal link for payment method and invoices. */
export async function portalLink(): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (isDemo) return { ok: false, error: "Not available in demo" };
  const c = await mine();
  if (!c) return down;
  try {
    const { data: prof } = await c.db.from("profiles").select("paddle_customer_id").eq("id", c.id).maybeSingle();
    if (!prof?.paddle_customer_id) return { ok: false, error: "No billing profile yet" };
    const s = await c.paddle.customerPortalSessions.create(prof.paddle_customer_id, c.sub ? [c.sub.paddle_subscription_id] : []);
    return { ok: true, url: s.urls.general.overview };
  } catch {
    return down;
  }
}

/** Stores the 18+ confirmation (with a timestamp) right before checkout opens. */
export async function confirmAdult(): Promise<Result> {
  if (isDemo) return { ok: true };
  const sb = await createServerSupabase();
  const { data } = (await sb?.auth.getUser()) ?? { data: { user: null } };
  const db = createAdminSupabase();
  if (!data.user || !db) return down;
  const { error } = await db.from("profiles").update({ adult_confirmed_at: new Date().toISOString() }).eq("id", data.user.id).is("adult_confirmed_at", null);
  return error ? down : { ok: true };
}
