import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ sub: {} as Record<string, unknown>, more: [] as Record<string, unknown>[], fail: "", orders: [] as unknown[], calls: [] as unknown[][] }));
vi.mock("@/lib/env", () => ({ isDemo: false, serverEnv: () => ({ PADDLE_PRICE_CHEAP_MONTHLY: "pri_c", PADDLE_PRICE_STUDIO_MONTHLY: "pri_s" }) }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: true }) }));
vi.mock("@/lib/server/hooks", () => ({ enqueue: vi.fn() }));
vi.mock("@/lib/server/paddle", async (real) => ({
  ...(await real<typeof import("@/lib/server/paddle")>()),
  paddleClient: () => ({ subscriptions: Object.fromEntries(["pause", "cancel", "update", "resume"].map((m) => [m, async (_id: string, a: unknown) => { if (h.fail) throw Object.assign(new Error(), { code: h.fail }); h.calls.push([m, a]); }])) }),
}));
vi.mock("@/lib/server/pro", () => ({ PRO_REFUSED: "", planBlocked: () => false }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({ from: () => {
  const q: Record<string, unknown> = { insert: async () => ({}), then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [{ paddle_subscription_id: "sub", ...h.sub }, ...h.more], error: null }).then(r) };
  for (const m of ["select", "eq", "in", "limit"]) q[m] = () => q;
  q.order = (col: string) => { h.orders.push(col); return q; };
  return q;
} }) }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u" } } }) } }) }));
import { cancelPlan, changePlan, confirmAdult, keepPlan, pausePlan } from "./actions";

beforeEach(() => { h.calls = []; h.more = []; h.fail = ""; h.sub = { status: "active", current_period_end: "2027-01-31T10:00:00+00:00", resumes_at: null }; });

it("a pause counts from the renewal date, not from today", async () => {
  expect(await pausePlan({ months: 1 })).toEqual({ ok: true });
  expect(h.calls).toEqual([["pause", { effectiveFrom: "next_billing_period", resumeAt: "2027-02-28T10:00:00.000Z" }]]);
});
it("cancelling works in every state: Paddle wants a paused plan cancelled at once, and a planned pause removed first", async () => {
  await cancelPlan({});
  h.sub = { ...h.sub, resumes_at: "2027-02-28T10:00:00+00:00" };
  await cancelPlan({});
  h.sub = { status: "paused", current_period_end: null, resumes_at: "2027-02-28T10:00:00+00:00" };
  await cancelPlan({});
  const end = ["cancel", { effectiveFrom: "next_billing_period" }];
  expect(h.calls).toEqual([end, ["update", { scheduledChange: null }], end, ["cancel", { effectiveFrom: "immediately" }]]);
  expect((await pausePlan({ months: 1 })).ok).toBe(false); // already paused
});
it("a bigger plan is paid for the days left, a smaller one is free of charge and gives no money back", async () => {
  h.sub = { ...h.sub, plan: "pro", billing_interval: "month" };
  await changePlan({ plan: "studio" });
  await changePlan({ plan: "cheap" });
  expect(h.calls.map(([, a]) => a)).toEqual([
    { items: [{ priceId: "pri_s", quantity: 1 }], prorationBillingMode: "prorated_immediately" },
    { items: [{ priceId: "pri_c", quantity: 1 }], prorationBillingMode: "do_not_bill" },
  ]);
  expect((await changePlan({ plan: "gold" })).ok).toBe(false);
});
it("cancels every live subscription, and a second one cannot be started", async () => {
  h.more = [{ paddle_subscription_id: "old", status: "past_due" }];
  await cancelPlan({});
  expect(h.calls.map(([m]) => m)).toEqual(["cancel", "cancel"]);
  expect(h.orders.slice(-2)).toEqual(["cancel_at_period_end", "updated_at"]); // one that still charges is shown
  expect(await confirmAdult()).toMatchObject({ ok: false, error: expect.stringContaining("already have a plan") });
});
it("keep my plan takes the cancel back without a charge, resume now starts a paused one, a declined card says so", async () => {
  h.sub = { status: "active", cancel_at_period_end: true };
  await keepPlan();
  h.sub = { status: "paused" };
  await keepPlan();
  expect(h.calls).toEqual([["update", { scheduledChange: null }], ["resume", { effectiveFrom: "immediately" }]]);
  h.fail = "subscription_payment_declined";
  expect(await keepPlan()).toEqual({ ok: false, error: "Your card was declined. Update your card, then try again.", card: true });
});
