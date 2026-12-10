import { Environment, Paddle } from "@paddle/paddle-node-sdk";
import { PLANS, type PlanId } from "@bloxreel/shared";
import { serverEnv } from "@/lib/env";
import type { createAdminSupabase } from "@/lib/supabase/admin";
import { enqueue } from "@/lib/server/hooks";

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;

export function paddleClient(): Paddle | null {
  const e = serverEnv();
  if (!e.PADDLE_API_KEY) return null;
  return new Paddle(e.PADDLE_API_KEY, { environment: e.PADDLE_ENV === "production" ? Environment.production : Environment.sandbox });
}

export function priceFor(plan: PlanId, billing: "monthly" | "yearly"): string | undefined {
  const e = serverEnv();
  const m = {
    cheap: { monthly: e.PADDLE_PRICE_CHEAP_MONTHLY, yearly: e.PADDLE_PRICE_CHEAP_YEARLY },
    pro: { monthly: e.PADDLE_PRICE_PRO_MONTHLY, yearly: e.PADDLE_PRICE_PRO_YEARLY },
  };
  return m[plan][billing];
}

export type PriceKind = { kind: "sub"; plan: PlanId; interval: "month" | "year" } | { kind: "pack"; videos: number };

export function classifyPrice(priceId: string | undefined | null): PriceKind | null {
  if (!priceId) return null;
  const e = serverEnv();
  const subs: [string | undefined, PlanId, "month" | "year"][] = [
    [e.PADDLE_PRICE_CHEAP_MONTHLY, "cheap", "month"],
    [e.PADDLE_PRICE_CHEAP_YEARLY, "cheap", "year"],
    [e.PADDLE_PRICE_PRO_MONTHLY, "pro", "month"],
    [e.PADDLE_PRICE_PRO_YEARLY, "pro", "year"],
  ];
  for (const [id, plan, interval] of subs) if (id === priceId) return { kind: "sub", plan, interval };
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
    scheduledChange?: { action?: string } | null;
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
export async function processPaddleEvent(db: Db, evt: PaddleEvt): Promise<PaddleOutcome> {
  const { error: dup } = await db.from("billing_events").insert({ event_id: evt.eventId, type: evt.eventType, occurred_at: evt.occurredAt });
  if (dup) {
    if (dup.code === "23505") return "duplicate";
    throw new Error(`billing_events insert: ${dup.message}`);
  }
  try {
    return await handle(db, evt);
  } catch (e) {
    // Un-record so Paddle's retry is processed instead of skipped as a duplicate.
    await db.from("billing_events").delete().eq("event_id", evt.eventId);
    throw e;
  }
}

async function userFor(db: Db, d: PaddleEvt["data"], subId: string | null | undefined): Promise<string | null> {
  if (d.customData?.user_id) return d.customData.user_id;
  if (subId) {
    const { data } = await db.from("subscriptions").select("user_id").eq("paddle_subscription_id", subId).maybeSingle();
    if (data?.user_id) return data.user_id;
  }
  if (d.customerId) {
    const { data } = await db.from("profiles").select("id").eq("paddle_customer_id", d.customerId).maybeSingle();
    if (data?.id) return data.id;
  }
  return null;
}

async function handle(db: Db, evt: PaddleEvt): Promise<PaddleOutcome> {
  const d = evt.data;
  const t = evt.eventType;

  if (SUB_EVENTS.has(t)) {
    const userId = await userFor(db, d, d.id);
    if (!userId) return "ignored";
    const { data: cur } = await db.from("subscriptions").select("updated_at").eq("paddle_subscription_id", d.id).maybeSingle();
    if (cur?.updated_at && new Date(cur.updated_at).getTime() > new Date(evt.occurredAt).getTime()) return "stale";

    const price = classifyPrice(d.items?.[0]?.price?.id);
    const { error } = await db.from("subscriptions").upsert(
      {
        user_id: userId,
        paddle_subscription_id: d.id,
        ...(price?.kind === "sub" ? { plan: price.plan, billing_interval: price.interval } : {}),
        status: STATUS[d.status ?? ""] ?? "active",
        current_period_start: d.currentBillingPeriod?.startsAt ?? null,
        current_period_end: d.currentBillingPeriod?.endsAt ?? null,
        cancel_at_period_end: d.scheduledChange?.action === "cancel",
        updated_at: evt.occurredAt,
      },
      { onConflict: "paddle_subscription_id" },
    );
    if (error) throw new Error(`subscriptions upsert: ${error.message}`);
    if (d.customerId) await db.from("profiles").update({ paddle_customer_id: d.customerId }).eq("id", userId).is("paddle_customer_id", null);
    return "ok";
  }

  if (t === "transaction.completed") {
    const userId = await userFor(db, d, d.subscriptionId);
    if (!userId) return "ignored";
    const ref = `paddle:${d.id}`;
    for (const it of d.items ?? []) {
      const price = classifyPrice(it.price?.id);
      if (price?.kind === "pack") {
        const { error } = await db.rpc("grant_credits", { p_user: userId, p_n: price.videos * (it.quantity ?? 1), p_bucket: "pack", p_ref: ref, p_expires: null });
        if (error) throw new Error(`grant_credits: ${error.message}`);
      } else if (price?.kind === "sub") {
        // BACKEND.md §10: a paid subscription transaction grants the month's plan credits, expiring at period end (no rollover).
        const { error } = await db.rpc("grant_credits", {
          p_user: userId,
          p_n: PLANS[price.plan].videosPerMonth,
          p_bucket: "plan",
          p_ref: ref,
          p_expires: d.billingPeriod?.endsAt ?? null,
        });
        if (error) throw new Error(`grant_credits: ${error.message}`);
      }
    }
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
