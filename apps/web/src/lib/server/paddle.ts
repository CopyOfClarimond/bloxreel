import * as Sentry from "@sentry/nextjs";
import { Environment, Paddle } from "@paddle/paddle-node-sdk";
import { PLAN_IDS, PLANS, type PlanId } from "@bloxreel/shared";
import { serverEnv } from "@/lib/env";
import type { createAdminSupabase } from "@/lib/supabase/admin";
import { enqueue } from "@/lib/server/hooks";

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;

export function paddleClient(): Paddle | null {
  const e = serverEnv();
  if (!e.PADDLE_API_KEY) return null;
  return new Paddle(e.PADDLE_API_KEY, { environment: e.PADDLE_ENV === "production" ? Environment.production : Environment.sandbox });
}

export function planPrices(): Record<PlanId, { monthly?: string; yearly?: string }> {
  const e = serverEnv();
  return {
    cheap: { monthly: e.PADDLE_PRICE_CHEAP_MONTHLY, yearly: e.PADDLE_PRICE_CHEAP_YEARLY },
    pro: { monthly: e.PADDLE_PRICE_PRO_MONTHLY, yearly: e.PADDLE_PRICE_PRO_YEARLY },
    studio: { monthly: e.PADDLE_PRICE_STUDIO_MONTHLY, yearly: e.PADDLE_PRICE_STUDIO_YEARLY },
  };
}
export const priceFor = (plan: PlanId, billing: "monthly" | "yearly"): string | undefined => planPrices()[plan][billing];

export type PriceKind = { kind: "sub"; plan: PlanId; interval: "month" | "year" } | { kind: "pack"; videos: number };

export function classifyPrice(priceId: string | undefined | null): PriceKind | null {
  if (!priceId) return null;
  const e = serverEnv();
  const subs = planPrices();
  for (const plan of PLAN_IDS) {
    if (subs[plan].monthly === priceId) return { kind: "sub", plan, interval: "month" };
    if (subs[plan].yearly === priceId) return { kind: "sub", plan, interval: "year" };
  }
  const packs: [string | undefined, number][] = [
    [e.PADDLE_PRICE_PACK10, 10],
    [e.PADDLE_PRICE_PACK30, 30],
    [e.PADDLE_PRICE_PACK90, 90],
  ];
  for (const [id, videos] of packs) if (id === priceId) return { kind: "pack", videos };
  return null;
}

// Minimal structural view of the SDK's camelCase notification entities.
type CustomData = { user_id?: string } | null;
type Item = { price?: { id?: string } | null; quantity?: number };
export type PaddleEvt = {
  eventId: string;
  eventType: string;
  occurredAt: string;
  data: {
    id: string;
    status?: string;
    customerId?: string | null;
    customData?: CustomData;
    items?: Item[];
    subscriptionId?: string | null;
    billingCycle?: { interval?: string };
    currentBillingPeriod?: { startsAt: string; endsAt: string } | null;
    billingPeriod?: { startsAt: string; endsAt: string } | null;
    scheduledChange?: { action?: string; effectiveAt?: string; resumeAt?: string | null } | null;
    /** transactions: 'web' | 'subscription_recurring' | 'subscription_update' | ... */
    origin?: string;
    /** adjustments */
    action?: string;
    type?: string;
    transactionId?: string;
  };
};

const SUB_EVENTS = new Set([
  "subscription.created",
  "subscription.activated",
  "subscription.updated",
  "subscription.canceled",
  "subscription.paused",
  "subscription.resumed",
  "subscription.past_due",
]);

const STATUS: Record<string, "active" | "past_due" | "paused" | "canceled"> = {
  active: "active",
  trialing: "active",
  past_due: "past_due",
  paused: "paused",
  canceled: "canceled",
};

export type PaddleOutcome = "duplicate" | "stale" | "ignored" | "ok";

// Plan state comes only from here. Events are deduped by event_id and stale ones (older than the stored row) are dropped.
// Recorded after the work: every step is safe to run twice (grants have a unique ref, mails a unique log row), while an event recorded
// first and then cut off by a crash or timeout would never be retried, and the payment would be lost.
export async function processPaddleEvent(db: Db, evt: PaddleEvt): Promise<PaddleOutcome> {
  const { data: seen, error } = await db.from("billing_events").select("event_id").eq("event_id", evt.eventId).maybeSingle();
  if (error) throw new Error(`billing_events read: ${error.message}`);
  if (seen) return "duplicate";
  const outcome = await handle(db, evt);
  const { error: e2 } = await db.from("billing_events").insert({ event_id: evt.eventId, type: evt.eventType, occurred_at: evt.occurredAt });
  if (e2 && e2.code !== "23505") throw new Error(`billing_events insert: ${e2.message}`);
  return outcome;
}

/** More than a month of a yearly period is left (or no end date is known). */
export const yearlyLocked = (end: string | null | undefined): boolean => !end || Date.parse(end) - Date.now() > 31 * 86_400_000;

/** n months later, on the last day of a shorter month (Jan 31 -> Feb 28), like Postgres' interval '1 month'. */
export function addMonth(isoTime: string, n = 1): string {
  const d = new Date(isoTime);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + n);
  if (d.getUTCDate() !== day) d.setUTCDate(0);
  return d.toISOString();
}

async function userFor(db: Db, d: PaddleEvt["data"], subId: string | null | undefined): Promise<string | null> {
  if (d.customData?.user_id) return d.customData.user_id;
  if (subId) {
    const { data, error } = await db.from("subscriptions").select("user_id").eq("paddle_subscription_id", subId).maybeSingle();
    if (error) throw new Error(`subscriptions read: ${error.message}`); // "ignored" would drop the payment for good
    if (data?.user_id) return data.user_id;
  }
  if (d.customerId) {
    const { data, error } = await db.from("profiles").select("id").eq("paddle_customer_id", d.customerId).maybeSingle();
    if (error) throw new Error(`profiles read: ${error.message}`);
    if (data?.id) return data.id;
  }
  return null;
}

/** The unused videos of a payment go. Yearly: the monthly ones too, and no new ones for the rest of that year. */
async function revoke(db: Db, transactionId: string, at: string, subscriptionId?: string | null): Promise<void> {
  const expire = async (like: string) => {
    const { data, error } = await db.from("credit_ledger").update({ expires_at: at }).like("ref", like).is("grant_id", null).select("id");
    if (error) throw new Error(`revoke credits: ${error.message}`);
    return data.length;
  };
  // The extra videos of a switch to a bigger plan.
  const { error: upErr } = await db.from("credit_ledger").update({ expires_at: at }).eq("reason", `upgrade:${transactionId}`).is("grant_id", null);
  if (upErr) throw new Error(`revoke upgrade: ${upErr.message}`);
  const had = await expire(`paddle:${transactionId}%`);
  if (!subscriptionId || !had) return; // no videos came with it: the small payment of a plan switch, and the plan itself was not refunded
  await expire(`year:${subscriptionId}:%`);
  const { error } = await db.from("subscriptions").update({ refunded_at: at }).eq("paddle_subscription_id", subscriptionId);
  if (error) throw new Error(`mark refunded: ${error.message}`);
}

async function handle(db: Db, evt: PaddleEvt): Promise<PaddleOutcome> {
  const d = evt.data;
  const t = evt.eventType;

  if (SUB_EVENTS.has(t)) {
    const userId = await userFor(db, d, d.id);
    if (!userId) return "ignored";
    const price = classifyPrice(d.items?.[0]?.price?.id);
    const next = d.scheduledChange;
    const row = {
      user_id: userId,
      paddle_subscription_id: d.id,
      ...(price?.kind === "sub" ? { plan: price.plan, billing_interval: price.interval } : {}),
      status: STATUS[d.status ?? ""] ?? "active",
      current_period_start: d.currentBillingPeriod?.startsAt ?? null,
      current_period_end: d.currentBillingPeriod?.endsAt ?? null,
      cancel_at_period_end: next?.action === "cancel",
      // before the pause starts: { pause, resumeAt }; while paused: { resume, effectiveAt }
      resumes_at: (next?.action === "pause" ? next.resumeAt : next?.action === "resume" ? next.effectiveAt : null) ?? null,
      updated_at: evt.occurredAt,
    };
    // The age check is part of the write: events arrive in parallel, and after a separate read an older one could still win.
    const update = async () => {
      const { data, error } = await db.from("subscriptions").update(row).eq("paddle_subscription_id", d.id).lte("updated_at", evt.occurredAt).select("id");
      if (error) throw new Error(`subscriptions update: ${error.message}`);
      return data.length > 0;
    };
    if (!(await update())) {
      const { error } = await db.from("subscriptions").insert(row);
      if (error && error.code !== "23505") throw new Error(`subscriptions insert: ${error.message}`);
      // A new subscription next to a live one: charged twice. Only an alarm, a failed read must not lose the event.
      if (!error && row.status !== "canceled") {
        const { data: other } = await db.from("subscriptions").select("id").eq("user_id", userId).in("status", ["active", "past_due", "paused"]).neq("paddle_subscription_id", d.id).limit(1);
        if (other?.length) Sentry.captureMessage(`user ${userId} has a second live subscription (${d.id})`);
      }
      if (error && !(await update())) return "stale"; // the row is newer; or it was made this moment by an older event and is updated now
    }
    if (d.customerId) await db.from("profiles").update({ paddle_customer_id: d.customerId }).eq("id", userId).is("paddle_customer_id", null);
    return "ok";
  }

  if (t === "transaction.completed") {
    // Someone paid. "Ignored" would lose the money silently: throw, so Sentry tells us and Paddle sends it again for days.
    const userId = await userFor(db, d, d.subscriptionId);
    if (!userId) throw new Error(`payment ${d.id}: no matching user`);
    const unknown = (d.items ?? []).map((it) => it.price?.id).filter((id) => !classifyPrice(id));
    if (unknown.length) throw new Error(`payment ${d.id}: price ${unknown.join(", ")} is not in the PADDLE_PRICE_* settings`);
    const ref = `paddle:${d.id}`;
    let bigger: PlanId | null = null;
    for (const [i, it] of (d.items ?? []).entries()) {
      const price = classifyPrice(it.price?.id);
      if (price?.kind === "pack") {
        const { error } = await db.rpc("grant_credits", { p_user: userId, p_n: price.videos * (it.quantity ?? 1), p_bucket: "pack", p_ref: i ? `${ref}:${i}` : ref, p_expires: null });
        if (error) throw new Error(`grant_credits: ${error.message}`);
      } else if (price?.kind === "sub") {
        if (d.origin === "subscription_payment_method_change") continue; // a $0 payment for saving a new card, not a new month
        // Switching plans mid-month is a small prorated payment, not a new month. The old plan can be on it too, as a credit.
        if (d.origin === "subscription_update") {
          if (!bigger || PLANS[price.plan].videosPerMonth > PLANS[bigger].videosPerMonth) bigger = price.plan;
          continue;
        }
        // BACKEND.md §10: a paid subscription transaction grants the month's plan credits, expiring at period end (no rollover).
        // A yearly plan pays once: this is month 1, the hourly job grants the other months (grant_yearly_credits).
        const monthEnd = addMonth(price.interval === "year" && d.billingPeriod ? d.billingPeriod.startsAt : evt.occurredAt);
        const { error } = await db.rpc("grant_credits", {
          p_user: userId,
          p_n: PLANS[price.plan].videosPerMonth,
          p_bucket: "plan",
          p_ref: i ? `${ref}:${i}` : ref,
          p_expires: price.interval === "month" && d.billingPeriod ? d.billingPeriod.endsAt : monthEnd, // never null: plan videos always expire
        });
        if (error) throw new Error(`grant_credits: ${error.message}`);
      }
    }
    if (bigger && d.subscriptionId) {
      const { error } = await db.rpc("grant_upgrade_credits", { p_user: userId, p_sub: d.subscriptionId, p_plan: bigger, p_videos: PLANS[bigger].videosPerMonth, p_reason: `upgrade:${d.id}` });
      if (error) throw new Error(`grant_upgrade_credits: ${error.message}`);
    }
    // The refund's event can come first (a failed payment event is sent again for days): then these videos go right away.
    const { data: back, error: backErr } = await db.from("billing_events").select("occurred_at").eq("event_id", `refunded:${d.id}`).maybeSingle();
    if (backErr) throw new Error(`refund read: ${backErr.message}`);
    if (back) await revoke(db, d.id, back.occurred_at, d.subscriptionId);
    // The free videos become approvable. If this cannot be queued, the hourly sweep does it.
    await enqueue("unlock-trial", { userId }).catch(() => undefined);
    return "ok";
  }

  // Money went back (BACKEND §10): the unused videos of that payment go too. Partial refunds are left to the owner.
  if (t === "adjustment.created" || t === "adjustment.updated") {
    const handled = d.status === "approved" && d.type === "full" && ["refund", "chargeback"].includes(d.action ?? "") && !!d.transactionId;
    // Money going back that the code leaves alone needs a person; a chargeback always does. Ids only.
    if (/^chargeback/.test(d.action ?? "") || (!handled && d.action === "refund"))
      Sentry.captureMessage(`paddle ${d.action} (${d.type}, ${d.status}): adjustment ${d.id}, transaction ${d.transactionId}`);
    if (!handled || !d.transactionId) return "ignored";
    const { error } = await db.from("billing_events").insert({ event_id: `refunded:${d.transactionId}`, type: "refund_marker", occurred_at: evt.occurredAt });
    if (error && error.code !== "23505") throw new Error(`refund marker: ${error.message}`);
    await revoke(db, d.transactionId, evt.occurredAt, d.subscriptionId);
    return "ok";
  }

  if (t === "transaction.payment_failed") {
    const userId = await userFor(db, d, d.subscriptionId);
    if (!userId) return "ignored";
    await enqueue("send-email", { kind: "payment_failed", userId, ref: d.id });
    return "ok";
  }
  return "ignored";
}
