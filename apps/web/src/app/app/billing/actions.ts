"use server";

import { z } from "zod";
import { isDemo } from "@/lib/env";
import { limit } from "@/lib/ratelimit";
import { paddleClient, priceFor } from "@/lib/server/paddle";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";

const reason = z.enum(["busy", "expensive", "views", "feature", "other"]);

const cancelSchema = z.object({
  reason: reason.optional(),
  note: z.string().max(300).optional(),
});
const pauseSchema = z.object({ months: z.union([z.literal(1), z.literal(2), z.literal(3)]) });
const planSchema = z.object({ plan: z.enum(["cheap", "pro"]) });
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
    .from("subscriptions").select("paddle_subscription_id,plan,billing_interval")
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
    await c.paddle.subscriptions.cancel(subId, { effectiveFrom: "next_billing_period" });
    await c.db.from("audit_log").insert({ user_id: c.id, action: "billing.cancel", meta: p.data });
  });
}

export async function pausePlan(input: unknown): Promise<Result> {
  const p = pauseSchema.safeParse(input);
  if (!p.success) return bad;
  if (isDemo) return { ok: true };
  return withSub(async (c, subId) => {
    const resume = new Date();
    resume.setUTCMonth(resume.getUTCMonth() + p.data.months);
    await c.paddle.subscriptions.pause(subId, { effectiveFrom: "next_billing_period", resumeAt: resume.toISOString() });
    await c.db.from("audit_log").insert({ user_id: c.id, action: "billing.pause", meta: p.data });
  });
}

export async function changePlan(input: unknown): Promise<Result> {
  const p = planSchema.safeParse(input);
  if (!p.success) return bad;
  if (isDemo) return { ok: true };
  return withSub(async (c, subId, _plan, interval) => {
    const priceId = priceFor(p.data.plan, interval === "year" ? "yearly" : "monthly");
    if (!priceId) throw new Error("price not configured");
    await c.paddle.subscriptions.update(subId, { items: [{ priceId, quantity: 1 }], prorationBillingMode: "prorated_immediately" });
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
