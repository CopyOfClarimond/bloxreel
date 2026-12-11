/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

const env: Record<string, string | undefined> = {
  PADDLE_PRICE_CHEAP_MONTHLY: "pri_cm", PADDLE_PRICE_PRO_YEARLY: "pri_py", PADDLE_PRICE_PACK10: "pri_p10", PADDLE_PRICE_PACK30: "pri_p30",
};
const enqueue = vi.hoisted(() => vi.fn());
vi.mock("@/lib/env", () => ({ serverEnv: () => env }));
vi.mock("@/lib/server/hooks", () => ({ enqueue }));
vi.mock("@paddle/paddle-node-sdk", () => ({ Paddle: class {}, Environment: {} }));
import { classifyPrice, processPaddleEvent, priceFor, type PaddleEvt } from "./paddle";

type S = { seen: Set<string>; subUpdatedAt: string | null; subUser: string | null; profileByCustomer: string | null; grants: any[]; upserts: any[]; deleted: string[]; failGrant: boolean };
const state = (o: Partial<S> = {}): S => ({ seen: new Set(), subUpdatedAt: null, subUser: null, profileByCustomer: null, grants: [], upserts: [], deleted: [], failGrant: false, ...o });

function fake(s: S) {
  return {
    from(table: string) {
      let op = "select";
      let arg: any;
      const b: any = {
        select: () => b,
        insert: (a: any) => {
          if (a.event_id) {
            if (s.seen.has(a.event_id)) return Promise.resolve({ error: { code: "23505", message: "dup" } });
            s.seen.add(a.event_id);
          }
          return Promise.resolve({ error: null });
        },
        upsert: (a: any) => { s.upserts.push(a); return Promise.resolve({ error: null }); },
        update: () => b,
        delete: () => { op = "delete"; return b; },
        eq: (_k: string, v: string) => { if (op === "delete") { s.deleted.push(v); s.seen.delete(v); } return b; },
        is: () => b,
        maybeSingle: async () => {
          if (table === "subscriptions") return { data: s.subUser || s.subUpdatedAt ? { user_id: s.subUser, updated_at: s.subUpdatedAt } : null };
          if (table === "profiles") return { data: s.profileByCustomer ? { id: s.profileByCustomer } : null };
          return { data: null };
        },
        then: (res: any) => Promise.resolve({ error: null }).then(res),
      };
      void arg;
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

beforeEach(() => enqueue.mockClear());

describe("price helpers", () => {
  it("classifies subs, packs and unknowns", () => {
    expect(classifyPrice("pri_cm")).toEqual({ kind: "sub", plan: "cheap", interval: "month" });
    expect(classifyPrice("pri_py")).toEqual({ kind: "sub", plan: "pro", interval: "year" });
    expect(classifyPrice("pri_p30")).toEqual({ kind: "pack", videos: 30 });
    expect(classifyPrice("nope")).toBeNull();
    expect(classifyPrice(undefined)).toBeNull();
    expect(priceFor("pro", "yearly")).toBe("pri_py");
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
  it("unknown user is ignored, no grant", async () => {
    const s = state();
    expect(await processPaddleEvent(fake(s), evt({ data: { customData: null } }))).toBe("ignored");
    expect(s.grants).toHaveLength(0);
  });
  it("a failing grant un-records the event so Paddle's retry runs again", async () => {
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
