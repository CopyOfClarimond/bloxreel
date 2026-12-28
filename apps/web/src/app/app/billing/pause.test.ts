import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ sub: {} as Record<string, unknown>, more: [] as Record<string, unknown>[], fail: "", log: [] as Record<string, unknown>[], logError: false, orders: [] as unknown[], calls: [] as unknown[][], locked: null as null | Set<string>, paddle: null as null | { price: string; scheduled?: unknown; end?: string } }));
vi.mock("@/lib/env", () => ({ isDemo: false, serverEnv: () => ({ PADDLE_PRICE_CHEAP_MONTHLY: "pri_c", PADDLE_PRICE_PRO_MONTHLY: "pri_p", PADDLE_PRICE_STUDIO_MONTHLY: "pri_s", PADDLE_PRICE_CHEAP_YEARLY: "pri_cy", PADDLE_PRICE_PRO_YEARLY: "pri_py" }) }));
vi.mock("@/lib/ratelimit", () => ({ limit: async (name: string, key: string) => {
  if (name !== "planChange" || !h.locked) return { ok: true };
  if (h.locked.has(key)) return { ok: false };
  h.locked.add(key);
  return { ok: true };
} }));
vi.mock("@/lib/server/hooks", () => ({ enqueue: vi.fn() }));
vi.mock("@/lib/server/paddle", async (real) => ({
  ...(await real<typeof import("@/lib/server/paddle")>()),
  paddleClient: () => ({ subscriptions: {
    ...Object.fromEntries(["pause", "cancel", "update", "resume"].map((m) => [m, async (_id: string, a: unknown) => {
      if (h.fail) throw Object.assign(new Error(), { code: h.fail });
      h.calls.push([m, a]);
      const price = (a as { items?: { priceId: string }[] }).items?.[0]?.priceId;
      if (price) h.paddle = { ...h.paddle, price }; // Paddle moves at once, our row waits for the webhook
    }])),
    // Unless a test says otherwise, Paddle agrees with the stored row.
    get: async () => {
      const year = h.sub.billing_interval === "year";
      const price = h.paddle?.price ?? ({ cheap: year ? "pri_cy" : "pri_c", pro: year ? "pri_py" : "pri_p", studio: "pri_s" } as Record<string, string>)[h.sub.plan as string];
      return { items: [{ price: { id: price } }], scheduledChange: h.paddle?.scheduled ?? null, currentBillingPeriod: { startsAt: (h.sub.current_period_start as string) ?? "2026-01-01T00:00:00Z", endsAt: h.paddle?.end ?? h.sub.current_period_end } };
    },
  } }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({ from: (table: string) => {
  if (table === "audit_log") {
    let since = "";
    const log: Record<string, unknown> = {
      insert: async (row: Record<string, unknown>) => { h.log.push({ at: new Date().toISOString(), ...row }); return {}; },
      select: () => log, eq: () => log,
      gte: (_c: string, v: string) => { since = v; return log; },
      then: (r: (v: unknown) => unknown) => Promise.resolve(h.logError ? { data: null, error: { message: "down" } } : { data: h.log.filter((x) => x.action === "billing.change_plan" && Date.parse(x.at as string) >= Date.parse(since)), error: null }).then(r),
    };
    return log;
  }
  const q: Record<string, unknown> = { update: () => q, is: () => q, insert: async () => ({}), then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [{ paddle_subscription_id: "sub", ...h.sub }, ...h.more], error: null }).then(r) };
  for (const m of ["select", "eq", "in", "limit"]) q[m] = () => q;
  q.order = (col: string) => { h.orders.push(col); return q; };
  return q;
} }) }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u" } } }) } }) }));
import { cancelPlan, changePlan, confirmAdult, keepPlan, pausePlan } from "./actions";

beforeEach(() => { h.calls = []; h.log = []; h.logError = false; h.more = []; h.fail = ""; h.paddle = null; h.locked = null; h.sub = { status: "active", current_period_end: "2027-01-31T10:00:00+00:00", resumes_at: null }; });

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
  h.sub = { ...h.sub, plan: "studio" };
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

// Switches in a row; the webhook moves the stored plan each time.
const hop = async (...plans: ("cheap" | "pro" | "studio")[]) => {
  for (const to of plans) {
    expect(await changePlan({ plan: to })).toEqual({ ok: true });
    h.sub = { ...h.sub, plan: to };
  }
  return h.calls.map(([, a]) => {
    const u = a as { items: { priceId: string }[]; prorationBillingMode: string };
    return `${u.items[0].priceId} ${u.prorationBillingMode === "do_not_bill" ? "free" : "charged"}`;
  });
};
const month = (plan: string) => { h.paddle = null; h.sub = { ...h.sub, plan, billing_interval: "month", current_period_start: "2026-01-01T00:00:00Z" }; };

it("down and up again in the same paid period is not charged twice", async () => {
  month("studio");
  expect(await hop("cheap", "studio")).toEqual(["pri_c free", "pri_s free"]);
  h.calls = []; h.log = []; month("pro");
  expect(await hop("cheap", "studio")).toEqual(["pri_c free", "pri_p free", "pri_s charged"]);
  h.calls = []; h.log = []; month("cheap");
  expect(await hop("studio")).toEqual(["pri_s charged"]);
});
it("a new period forgets what was paid before", async () => {
  month("studio");
  await hop("cheap");
  h.calls = []; h.sub = { ...h.sub, current_period_start: "2099-01-01T00:00:00Z" };
  expect(await hop("studio")).toEqual(["pri_s charged"]);
});
it("unreadable history changes nothing", async () => {
  month("cheap"); h.logError = true;
  expect(await changePlan({ plan: "studio" })).toMatchObject({ ok: false });
  expect(h.calls).toEqual([]);
});
it("a yearly plan goes down only in its last month", async () => {
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
  h.sub = { ...h.sub, plan: "pro", billing_interval: "year", current_period_end: inDays(40) };
  expect(await changePlan({ plan: "cheap" })).toEqual({ ok: false, error: expect.stringMatching(/^You paid for Pro until .+\. You can switch to a smaller plan in the last month\.$/) });
  expect(h.calls).toEqual([]);
  h.sub = { ...h.sub, current_period_end: inDays(20) };
  expect(await changePlan({ plan: "cheap" })).toEqual({ ok: true });
});
it("a pack's 18+ box can be confirmed next to a live plan", async () => {
  expect((await confirmAdult(true)).ok).toBe(true);
});
it("a second switch before the webhook is refused, then works", async () => {
  month("cheap");
  expect(await changePlan({ plan: "studio" })).toEqual({ ok: true });
  expect(await changePlan({ plan: "pro" })).toEqual({ ok: false, error: "Your last change is still being processed. Try again in a minute." });
  expect(h.calls).toHaveLength(1);
  h.sub = { ...h.sub, plan: "studio" };
  expect(await changePlan({ plan: "pro" })).toEqual({ ok: true });
});
it("two switches at once: exactly one reaches Paddle", async () => {
  month("cheap"); h.locked = new Set();
  const r = await Promise.all([changePlan({ plan: "studio" }), changePlan({ plan: "pro" })]);
  expect(r.filter((x) => x.ok)).toHaveLength(1);
  expect(r).toContainEqual({ ok: false, error: "Your plan change is still being processed." });
  expect(h.calls).toHaveLength(1);
});
it("Starter, Studio, Starter, Studio is charged once", async () => {
  month("cheap");
  expect(await hop("studio", "cheap", "studio")).toEqual(["pri_s charged", "pri_c free", "pri_s free"]);
});
it("refuses when Paddle's period has ended, a change is planned, or the price is unknown", async () => {
  month("cheap");
  for (const paddle of [{ price: "pri_c", end: "2020-01-01T00:00:00Z" }, { price: "pri_c", scheduled: { action: "cancel" } }, { price: "pri_x" }]) {
    h.paddle = paddle;
    expect((await changePlan({ plan: "studio" })).ok).toBe(false);
  }
  expect(h.calls).toEqual([]);
});
