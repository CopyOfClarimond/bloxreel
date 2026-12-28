/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

const env: Record<string, string | undefined> = {
  PADDLE_PRICE_CHEAP_MONTHLY: "pri_cm", PADDLE_PRICE_PRO_YEARLY: "pri_py", PADDLE_PRICE_STUDIO_MONTHLY: "pri_sm", PADDLE_PRICE_STUDIO_YEARLY: "pri_sy", PADDLE_PRICE_PACK10: "pri_p10", PADDLE_PRICE_PACK30: "pri_p30",
};
const enqueue = vi.hoisted(() => vi.fn());
const alarm = vi.hoisted(() => vi.fn());
vi.mock("@sentry/nextjs", () => ({ captureMessage: alarm }));
vi.mock("@/lib/env", () => ({ serverEnv: () => env }));
vi.mock("@/lib/server/hooks", () => ({ enqueue }));
vi.mock("@paddle/paddle-node-sdk", () => ({ Paddle: class {}, Environment: {} }));
import { addMonth, classifyPrice, processPaddleEvent, priceFor, type PaddleEvt } from "./paddle";

type S = { seen: Set<string>; subUpdatedAt: string | null; subUser: string | null; profileByCustomer: string | null; grants: any[]; upserts: any[]; updates: any[]; revoked: string[]; hadGrant: boolean; failGrant: boolean; readError: boolean; otherSub?: boolean };
const state = (o: Partial<S> = {}): S => ({ seen: new Set(), subUpdatedAt: null, subUser: null, profileByCustomer: null, grants: [], upserts: [], updates: [], revoked: [], hadGrant: true, failGrant: false, readError: false, ...o });

function fake(s: S) {
  return {
    from(table: string) {
      let last = "";
      let patch: any = null;
      let rows: unknown[] = [];
      const b: any = {
        select: () => b,
        insert: (a: any) => {
          if (a.event_id) {
            if (s.seen.has(a.event_id)) return Promise.resolve({ error: { code: "23505", message: "dup" } });
            s.seen.add(a.event_id);
          }
          if (table === "subscriptions") {
            if (s.subUpdatedAt) return Promise.resolve({ error: { code: "23505", message: "dup" } });
            s.upserts.push(a);
          }
          return Promise.resolve({ error: null });
        },
        update: (a: any) => { patch = a; s.updates.push({ table, ...a }); if (table === "credit_ledger" && s.hadGrant) rows = [{ id: 1 }]; return b; },
        lte: (_k: string, v: string) => { if (s.subUpdatedAt && s.subUpdatedAt <= v) { s.upserts.push(patch); rows = [{ id: 1 }]; } return b; },
        eq: (_k: string, v: string) => { last = v; return b; },
        like: (_k: string, v: string) => { s.revoked.push(v); return b; },
        is: () => b,
        in: () => b,
        neq: () => { if (s.otherSub) rows = [{ id: "other" }]; return b; },
        limit: () => b,
        maybeSingle: async () => {
          if (s.readError) return { data: null, error: { message: "read failed" } };
          if (table === "billing_events") return { data: s.seen.has(last) ? { event_id: last, occurred_at: "2026-12-12T00:00:00Z" } : null };
          if (table === "subscriptions") return { data: s.subUser || s.subUpdatedAt ? { user_id: s.subUser, updated_at: s.subUpdatedAt } : null };
          if (table === "profiles") return { data: s.profileByCustomer ? { id: s.profileByCustomer } : null };
          return { data: null };
        },
        then: (res: any) => Promise.resolve({ data: rows, error: null }).then(res),
      };
      return b;
    },
    rpc: async (name: string, a: any) => {
      if (s.failGrant) return { error: { message: "db down" } };
      s.grants.push({ name, ...a });
      return { error: null };
    },
  } as never;
}

const evt = (o: Partial<Omit<PaddleEvt, "data">> & { data?: Partial<PaddleEvt["data"]> } = {}): PaddleEvt => ({
  eventId: "evt_1", eventType: "transaction.completed", occurredAt: "2026-12-11T10:00:00Z", ...o,
  data: { id: "txn_1", customData: { user_id: "u1" }, items: [{ price: { id: "pri_p10" }, quantity: 2 }], ...o.data },
});

beforeEach(() => { alarm.mockReset(); enqueue.mockReset().mockResolvedValue(undefined); });

describe("price helpers", () => {
  it("classifies subs, packs and unknowns", () => {
    expect(classifyPrice("pri_cm")).toEqual({ kind: "sub", plan: "cheap", interval: "month" });
    expect(classifyPrice("pri_py")).toEqual({ kind: "sub", plan: "pro", interval: "year" });
    expect(classifyPrice("pri_p30")).toEqual({ kind: "pack", videos: 30 });
    expect(classifyPrice("nope")).toBeNull();
    expect(classifyPrice(undefined)).toBeNull();
    expect(priceFor("pro", "yearly")).toBe("pri_py");
    expect(classifyPrice("pri_sm")).toEqual({ kind: "sub", plan: "studio", interval: "month" });
    expect(classifyPrice("pri_sy")).toEqual({ kind: "sub", plan: "studio", interval: "year" });
    expect(priceFor("studio", "monthly")).toBe("pri_sm");
  });
});

describe("processPaddleEvent", () => {
  it("pack purchase grants videos x quantity with a stable ref", async () => {
    const s = state();
    expect(await processPaddleEvent(fake(s), evt())).toBe("ok");
    expect(s.grants).toEqual([{ name: "grant_credits", p_user: "u1", p_n: 20, p_bucket: "pack", p_ref: "paddle:txn_1", p_expires: null }]);
  });
  it("same event id twice is a duplicate and grants once", async () => {
    const s = state();
    await processPaddleEvent(fake(s), evt());
    expect(await processPaddleEvent(fake(s), evt())).toBe("duplicate");
    expect(s.grants).toHaveLength(1);
  });
  it("subscription payment grants the plan month, expiring at period end", async () => {
    const s = state();
    await processPaddleEvent(fake(s), evt({ data: { items: [{ price: { id: "pri_cm" } }], billingPeriod: { startsAt: "a", endsAt: "2027-01-11T00:00:00Z" } } }));
    expect(s.grants[0]).toMatchObject({ p_n: 30, p_bucket: "plan", p_expires: "2027-01-11T00:00:00Z" });
  });
  it("a yearly payment grants one month, never the whole year", async () => {
    const s = state();
    await processPaddleEvent(fake(s), evt({ data: { items: [{ price: { id: "pri_py" } }], billingPeriod: { startsAt: "2027-01-31T10:00:00.000Z", endsAt: "2028-01-31T10:00:00.000Z" } } }));
    expect(s.grants[0]).toMatchObject({ p_n: 60, p_expires: "2027-02-28T10:00:00.000Z" });
    expect(addMonth("2026-12-11T00:00:00.000Z")).toBe("2027-01-11T00:00:00.000Z");
  });
  it("a Studio payment grants 120 videos", async () => {
    const s = state();
    await processPaddleEvent(fake(s), evt({ data: { items: [{ price: { id: "pri_sm" } }], billingPeriod: { startsAt: "a", endsAt: "2027-01-11T00:00:00Z" } } }));
    expect(s.grants[0]).toMatchObject({ p_n: 120, p_bucket: "plan" });
  });
  it("switching plans mid-month asks the database for the difference, never for a second month", async () => {
    const s = state();
    const items = [{ price: { id: "pri_cm" } }, { price: { id: "pri_sm" } }]; // the old plan as a credit, the new one as a charge
    expect(await processPaddleEvent(fake(s), evt({ data: { origin: "subscription_update", subscriptionId: "sub_1", items } }))).toBe("ok");
    expect(s.grants).toEqual([{ name: "grant_upgrade_credits", p_user: "u1", p_sub: "sub_1", p_plan: "studio", p_videos: 120, p_reason: "upgrade:txn_1" }]);
  });
  it("saving a new card is not a new month: no videos", async () => {
    const s = state();
    expect(await processPaddleEvent(fake(s), evt({ data: { origin: "subscription_payment_method_change", subscriptionId: "sub_1", items: [{ price: { id: "pri_cm" } }] } }))).toBe("ok");
    expect(s.grants).toEqual([]);
  });
  it("a payment unlocks the free video, and a queue outage does not lose the payment", async () => {
    enqueue.mockRejectedValueOnce(new Error("down"));
    const s = state();
    expect(await processPaddleEvent(fake(s), evt())).toBe("ok");
    expect(enqueue).toHaveBeenCalledWith("unlock-trial", { userId: "u1" });
    expect(s.grants).toHaveLength(1);
  });
  it("a full approved refund takes the unused videos back; partial or pending ones do not", async () => {
    const adj = (o: object) => evt({ eventType: "adjustment.updated", data: { id: "adj_1", action: "refund", type: "full", status: "approved", transactionId: "txn_9", subscriptionId: "sub_1", ...o } });
    const s = state();
    expect(await processPaddleEvent(fake(s), adj({}))).toBe("ok");
    expect(s.revoked).toEqual(["paddle:txn_9%", "year:sub_1:%"]);
    expect(s.updates).toContainEqual({ table: "subscriptions", refunded_at: "2026-12-11T10:00:00Z" }); // a refunded year gets no more monthly videos
    const sw = state({ hadGrant: false });
    await processPaddleEvent(fake(sw), adj({}));
    expect(sw.updates.some((x) => x.table === "subscriptions")).toBe(false); // only a plan switch was refunded: the plan goes on
    for (const o of [{ type: "partial" }, { status: "pending_approval" }, { action: "credit" }]) {
      const n = state();
      expect(await processPaddleEvent(fake(n), adj(o))).toBe("ignored");
      expect(n.revoked).toEqual([]);
    }
  });
  it("a refund that arrives before its payment event still takes the videos back", async () => {
    const s = state();
    await processPaddleEvent(fake(s), evt({ eventId: "evt_r", eventType: "adjustment.created", data: { id: "adj_1", action: "refund", type: "full", status: "approved", transactionId: "txn_1" } }));
    s.revoked.length = 0;
    await processPaddleEvent(fake(s), evt());
    expect(s.grants).toHaveLength(1);
    expect(s.revoked).toEqual(["paddle:txn_1%"]);
  });
  it("remembers when a paused plan charges again, before and during the pause", async () => {
    const at = async (scheduledChange: object | null) => {
      const s = state();
      await processPaddleEvent(fake(s), evt({ eventType: "subscription.updated", data: { status: "active", scheduledChange: scheduledChange as never } }));
      return s.upserts[0].resumes_at;
    };
    expect(await at({ action: "pause", effectiveAt: "a", resumeAt: "2027-02-11T00:00:00Z" })).toBe("2027-02-11T00:00:00Z");
    expect(await at({ action: "resume", effectiveAt: "2027-02-11T00:00:00Z", resumeAt: null })).toBe("2027-02-11T00:00:00Z");
    expect(await at({ action: "cancel", effectiveAt: "a", resumeAt: null })).toBeNull();
    expect(await at(null)).toBeNull();
    expect(addMonth("2027-01-31T00:00:00.000Z", 2)).toBe("2027-03-31T00:00:00.000Z");
  });
  it("a database read error throws, so Paddle retries instead of the payment being ignored", async () => {
    const s = state({ readError: true });
    await expect(processPaddleEvent(fake(s), evt())).rejects.toThrow(/read failed/);
    expect(s.seen.size).toBe(0);
  });
  it("a payment we cannot place fails loudly and is tried again, never swallowed", async () => {
    const s = state();
    await expect(processPaddleEvent(fake(s), evt({ data: { customData: null } }))).rejects.toThrow(/no matching user/);
    await expect(processPaddleEvent(fake(s), evt({ data: { items: [{ price: { id: "pri_forgotten" } }] } }))).rejects.toThrow(/pri_forgotten/);
    expect(s.grants).toHaveLength(0);
    expect(s.seen.size).toBe(0);
  });
  it("a failing grant leaves the event unrecorded so Paddle's retry runs again", async () => {
    const s = state({ failGrant: true });
    await expect(processPaddleEvent(fake(s), evt())).rejects.toThrow(/db down/);
    expect(s.seen.has("evt_1")).toBe(false);
    s.failGrant = false;
    expect(await processPaddleEvent(fake(s), evt())).toBe("ok");
  });
  it("subscription event older than the stored row is stale and not written", async () => {
    const s = state({ subUpdatedAt: "2026-12-11T12:00:00Z" });
    const r = await processPaddleEvent(fake(s), evt({ eventType: "subscription.updated", data: { status: "active", items: [{ price: { id: "pri_cm" } }] } }));
    expect(r).toBe("stale");
    expect(s.upserts).toHaveLength(0);
  });
  it("subscription event writes plan and status from the event", async () => {
    const s = state();
    await processPaddleEvent(fake(s), evt({ eventType: "subscription.canceled", data: { id: "sub_1", status: "canceled", items: [{ price: { id: "pri_py" } }], scheduledChange: { action: "cancel" } } }));
    expect(s.upserts[0]).toMatchObject({ user_id: "u1", paddle_subscription_id: "sub_1", plan: "pro", billing_interval: "year", status: "canceled", cancel_at_period_end: true });
  });
  it("payment_failed enqueues the email job", async () => {
    await processPaddleEvent(fake(state()), evt({ eventType: "transaction.payment_failed" }));
    expect(enqueue).toHaveBeenCalledWith("send-email", { kind: "payment_failed", userId: "u1", ref: "txn_1" });
  });
  it("unrelated event types are ignored", async () => {
    expect(await processPaddleEvent(fake(state()), evt({ eventType: "customer.created" }))).toBe("ignored");
  });
});

it("a second live subscription raises an alarm", async () => {
  const sub = (id: string) => evt({ eventId: id, eventType: "subscription.created", data: { id, status: "active", items: [{ price: { id: "pri_cm" } }] } });
  await processPaddleEvent(fake(state()), sub("sub_1"));
  expect(alarm).not.toHaveBeenCalled();
  await processPaddleEvent(fake(state({ otherSub: true })), sub("sub_2"));
  expect(alarm).toHaveBeenCalledOnce();
});

it("money going back that we leave alone raises an alarm, and every chargeback does", async () => {
  const adj = (o: object) => evt({ eventId: JSON.stringify(o), eventType: "adjustment.updated", data: { id: "adj_1", action: "refund", type: "full", status: "approved", transactionId: "txn_9", ...o } });
  await processPaddleEvent(fake(state()), adj({}));
  expect(alarm).not.toHaveBeenCalled();
  for (const o of [{ type: "partial" }, { action: "chargeback" }, { action: "chargeback", type: "partial" }]) await processPaddleEvent(fake(state()), adj(o));
  expect(alarm).toHaveBeenCalledTimes(3);
});
