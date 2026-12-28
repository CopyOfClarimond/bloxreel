"use client";

import { PACKS, PLAN_IDS, PLANS, type PlanId } from "@bloxreel/shared";
import { PLAN_NEW } from "@/lib/data/plan";
import { ArrowUpRight, CalendarDays, Check } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { buyPack, changePlan, confirmAdult, keepPlan, portalLink } from "@/app/app/billing/actions";
import { arrowKeys } from "@/lib/arrowKeys";
import { useDashboard } from "@/lib/data/store";
import { isDemo } from "@/lib/env";
import { MOCK_BILLING, type BillingData, type CheckoutCfg } from "./mock";
import { initPaddle, openCheckout, refreshAfterPayment } from "./paddle";
import Roll from "./Roll";

const card = "rounded-[20px] border border-line bg-surface";
const btn =
  "inline-flex items-center justify-center rounded-xl border border-line px-4 py-2.5 text-sm font-semibold transition-[transform,opacity] duration-150 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white [@media(hover:hover)]:hover:bg-white/5 disabled:opacity-40";

const offline = { ok: false, error: "Couldn't reach the server. Nothing was changed." } as const;

export default function BillingView({ data, checkout }: { data?: BillingData; checkout?: CheckoutCfg | null }) {
  const B = data ?? MOCK_BILLING;
  const [pack, setPack] = useState<(typeof PACKS)[number]["id"]>("pack30");
  const [plan, setPlan] = useState<PlanId>(B.plan ?? "cheap");
  const { reload } = useDashboard();
  const router = useRouter();
  const refresh = () => {
    router.refresh();
    reload(true);
  };
  // Paddle's own emails ("update your card") link here with ?_ptxn=, and Paddle.js opens it by itself once started.
  useEffect(() => {
    if (!checkout || !new URLSearchParams(location.search).has("_ptxn")) return;
    initPaddle(checkout, () => refreshAfterPayment(refresh)).catch(() => toast.error("Couldn't open checkout. Check your connection and try again."));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh is new on every render; start once per checkout config
  }, [checkout]);
  const [pending, start] = useTransition();
  const [kept, setKept] = useState(false); // no second tap while the webhook is on its way
  const openPortal = () =>
    start(async () => {
      const r = await portalLink().catch(() => offline);
      // same tab: a window opened after waiting for the server is blocked as a popup
      if (r.ok) location.assign(r.url);
      else toast.error(r.error);
    });
  const failed = (r: { error: string; card?: boolean }) =>
    void toast.error(r.error, r.card ? { action: { label: "Update card", onClick: openPortal } } : undefined);
  const canSwitch = B.state === "active" || B.state === "past_due";
  const [adult, setAdult] = useState(false);
  const noDown = !!B.plan && B.noDown && PLANS[plan].priceMonthlyUsd < PLANS[B.plan].priceMonthlyUsd;
  const sel = PACKS.find((p) => p.id === pack)!;
  const total = Math.max(1, B.planTotal + B.packVideos);
  const left = B.planTotal - B.planUsed + B.packVideos;
  const days = Math.floor(left / B.postsPerDay);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 tabular-nums">
      <h1 className="font-display text-3xl font-extrabold">Billing</h1>

      <section className={`${card} p-6`} aria-labelledby="cur">
        <p id="cur" className="text-sm text-muted">Current plan</p>
        {B.plan ? (
          <>
            <p className="mt-1 text-2xl font-bold">
              {PLANS[B.plan].label} · {B.yearly ? `$${PLANS[B.plan].priceYearlyUsd}/yr` : `$${PLANS[B.plan].priceMonthlyUsd}/mo`}
              {B.state === "paused" && B.renews === "-" ? " · paused" : ` · ${{ active: "renews", past_due: "renews", ending: "ends", pausing: "pauses", paused: "paused until" }[B.state]} ${B.renews}`}
            </p>
            <p className={`mt-1 text-sm ${B.state === "past_due" ? "text-amber-800" : "text-muted"}`}>
              {B.state === "past_due"
                ? "Your last payment didn't go through. Update your card below to keep your plan."
                : B.state === "ending"
                  ? "Your plan is cancelled. You won't be charged again, and posts that are already scheduled still go out."
                  : B.state === "paused"
                    ? "No charges until then. We'll email you 3 days before your plan starts again. Your videos and lessons stay saved."
                    : B.state === "pausing"
                      ? `No charge on ${B.renews}. Your plan starts again, and you're charged, on ${B.resumes}. We'll email you 3 days before.`
                    : "We'll email you 3 days before."}
            </p>
            {(B.state === "ending" || B.state === "paused") && (
              <>
                {B.state === "paused" && <p className="mt-2 text-sm text-muted">Resume now starts your plan again and charges you today.</p>}
                <button
                  type="button"
                  disabled={pending || kept}
                  onClick={() =>
                    start(async () => {
                      const r = await keepPlan().catch(() => offline);
                      if (!r.ok) return failed(r);
                      setKept(true);
                      toast.success(isDemo ? "Done (demo)" : "Done. It can take a few seconds to show.");
                      if (!isDemo) refreshAfterPayment(refresh);
                    })
                  }
                  className={`${btn} mt-4`}
                >
                  {pending ? "One moment…" : B.state === "paused" ? "Resume now" : "Keep my plan"}
                </button>
              </>
            )}
          </>
        ) : (
          <>
            <p className="mt-1 text-2xl font-bold">No plan</p>
            <p className="mt-1 text-sm text-muted">Pick a plan to get new videos every month.</p>
            <Link href="/app/upgrade" className={`${btn} mt-4`}>See plans</Link>
          </>
        )}
      </section>

      <section className={`${card} p-6`} aria-labelledby="use">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id="use" className="text-sm text-muted">{B.plan ? "Videos this month" : "Videos left"}</h2>
            <p className="mt-1 text-2xl font-bold">
              {B.plan ? <>{B.planUsed} of {B.planTotal} used <span className="text-base font-medium text-muted">+ {B.packVideos} pack videos</span></> : `${B.packVideos} pack videos`}
            </p>
          </div>
          <div className="sm:text-right">
            <p className="flex items-center gap-1.5 text-sm text-muted"><CalendarDays size={14} aria-hidden /> Days of videos left</p>
            <p className="text-2xl font-bold"><Roll value={days} /></p>
          </div>
        </div>
        <div
          className="mt-4 flex h-3 overflow-hidden rounded-full bg-white/5"
          role="img"
          aria-label={`${B.planUsed} of ${B.planTotal} plan videos used, ${B.packVideos} pack videos`}
        >
          <div className="bg-accent" style={{ width: `${(B.planUsed / total) * 100}%` }} />
          <div className="bg-white/30" style={{ width: `${(B.packVideos / total) * 100}%` }} />
        </div>
        <p className="mt-2 text-sm text-muted">{B.plan && (B.state === "active" || B.state === "past_due") && !B.yearly ? `Plan videos reset on ${B.renews}. ` : ""}Pack videos don&apos;t expire.</p>
      </section>

      {B.plan && (<>
      <section className={`${card} p-6`} aria-labelledby="packs">
        <h2 id="packs" className="text-lg font-bold">Buy more videos</h2>
        <div role="radiogroup" onKeyDown={arrowKeys} aria-labelledby="packs" className="mt-4 grid grid-cols-3 gap-3">
          {PACKS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={pack === p.id}
              onClick={() => setPack(p.id)}
              className={`rounded-2xl border p-4 text-left transition-[transform,border-color] duration-150 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                pack === p.id ? "border-white bg-white/5" : "border-line"
              }`}
            >
              <span className="block text-xl font-bold">{p.videos}</span>
              <span className="text-sm text-muted">videos · ${p.priceUsd}</span>
            </button>
          ))}
        </div>
        {!B.adult && (
          <label className="mt-4 flex w-fit cursor-pointer items-center gap-3 text-sm">
            <input type="checkbox" required checked={adult} onChange={(e) => setAdult(e.target.checked)} className="size-5 accent-[var(--accent)]" />
            I&apos;m 18 or older
          </label>
        )}
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              if (!B.adult && !adult) return void toast.error("Tick the box to continue");
              const r = await buyPack({ packId: pack }).catch(() => offline);
              if (!r.ok) return void toast.error(r.error);
              const priceId = checkout?.prices.packs[pack];
              if (!checkout || !priceId) return void toast.error("Payments aren't switched on yet. Nothing was charged.");
              try {
                if (!B.adult) {
                  const a = await confirmAdult(true); // stores the 18+ timestamp before any payment
                  if (!a.ok) return void toast.error(a.error);
                }
                await openCheckout(checkout, priceId, () => {
                  toast.success("Payment received. Your videos show up in a few seconds.");
                  refreshAfterPayment(refresh);
                });
              } catch {
                toast.error("Couldn't open checkout. Check your connection and try again.");
              }
            })
          }
          className={`${btn} mt-4 w-full`}
        >
          {pending ? "One moment…" : `Buy ${sel.videos} videos · $${sel.priceUsd}`}
        </button>
      </section>

      <section id="plan" className={`${card} scroll-mt-24 p-6`} aria-labelledby="chg">
        <h2 id="chg" className="text-lg font-bold">Change plan</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-3" role="radiogroup" onKeyDown={arrowKeys} aria-labelledby="chg">
          {PLAN_IDS.map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={plan === id}
              onClick={() => setPlan(id)}
              className={`rounded-2xl border p-4 text-left transition-[transform,border-color] duration-150 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${plan === id ? "border-white bg-white/5" : "border-line"}`}
            >
              <span className="block font-bold">{PLANS[id].label}</span>
              <span className="block text-xl font-bold">${B.yearly ? PLANS[id].priceYearlyUsd : PLANS[id].priceMonthlyUsd}<span className="text-sm font-medium text-muted">/{B.yearly ? "yr" : "mo"}</span></span>
              {PLAN_NEW[id].map((t) => <span key={t} className="mt-1 block text-sm text-muted">{t}</span>)}
            </button>
          ))}
        </div>
        {noDown ? (
          <p className="mt-4 text-sm text-muted">You paid for {PLANS[B.plan!].label} until {B.renews}. You can switch to a smaller plan in the last month.</p>
        ) : (<>
        <p className="mt-3 flex items-start gap-2 text-sm text-muted">
          <Check size={16} aria-hidden className="mt-0.5 shrink-0" />
          {!canSwitch
            ? "You can switch plans once your plan is active again."
            : B.plan && PLANS[plan].priceMonthlyUsd < PLANS[B.plan].priceMonthlyUsd
            ? `The switch is right away and costs nothing. You keep the videos you have left this month, and there is no money back for this period. Next payment: the ${PLANS[plan].label} price.${PLANS[plan].maxGames < Infinity ? ` Your first ${PLANS[plan].maxGames} games keep filming, the others stay visible.` : ""}`
            : "Going up: you pay the difference for the days left in this period, and the extra videos for the days left of this month arrive right away. Going back to a plan you already paid for in this period is free."}
        </p>
        <button
          type="button"
          disabled={plan === B.plan || pending || !canSwitch}
          onClick={() =>
            start(async () => {
              const r = await changePlan({ plan }).catch(() => offline);
              if (!r.ok) return failed(r);
              toast.success(isDemo ? "Plan changed (demo)" : "Plan changed. It can take a few seconds to show.");
              if (!isDemo) refreshAfterPayment(refresh);
            })
          }
          className={`${btn} mt-4`}
        >
          {plan === B.plan ? `You're on ${PLANS[plan].label}` : pending ? "Switching…" : `Switch to ${PLANS[plan].label}`}
        </button>
        </>)}
      </section>
      </>)}

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <button
          type="button"
          disabled={pending}
          onClick={openPortal}
          className="inline-flex items-center gap-1 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40"
        >
          Payment method &amp; invoices <ArrowUpRight size={14} aria-hidden />
        </button>
        {B.plan && B.state !== "ending" && (
          <Link href="/app/billing/cancel" className="text-muted underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-white">
            Cancel plan
          </Link>
        )}
      </div>
    </div>
  );
}
