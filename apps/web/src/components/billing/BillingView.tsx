"use client";

import { PACKS, PLANS, type PlanId } from "@bloxreel/shared";
import { ArrowUpRight, CalendarDays, Check } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { buyPack, changePlan, portalLink } from "@/app/app/billing/actions";
import { MOCK_BILLING, type BillingData, type CheckoutCfg } from "./mock";
import { openCheckout } from "./paddle";
import Roll from "./Roll";

const card = "rounded-[20px] border border-line bg-surface shadow-card";
const btn =
  "inline-flex items-center justify-center rounded-xl border border-line px-4 py-2.5 text-sm font-semibold transition-[transform,opacity] duration-150 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white [@media(hover:hover)]:hover:bg-white/5 disabled:opacity-40";

export default function BillingView({ data, checkout }: { data?: BillingData; checkout?: CheckoutCfg | null }) {
  const B = data ?? MOCK_BILLING;
  const [pack, setPack] = useState<(typeof PACKS)[number]["id"]>("pack30");
  const [plan, setPlan] = useState<PlanId>(B.plan);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const sel = PACKS.find((p) => p.id === pack)!;
  const total = B.planTotal + B.packVideos;
  const left = B.planTotal - B.planUsed + B.packVideos;
  const days = Math.floor(left / B.postsPerDay);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 tabular-nums">
      <h1 className="font-display text-3xl font-extrabold">Billing</h1>

      <section className={`${card} p-6`} aria-labelledby="cur">
        <p id="cur" className="text-sm text-muted">Current plan</p>
        <p className="mt-1 text-2xl font-bold">
          {PLANS[B.plan].label} · ${PLANS[B.plan].priceMonthlyUsd}/mo · renews {B.renews}
        </p>
        <p className="mt-1 text-sm text-muted">We&apos;ll email you 3 days before.</p>
      </section>

      <section className={`${card} p-6`} aria-labelledby="use">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 id="use" className="text-sm text-muted">Videos this month</h2>
            <p className="mt-1 text-2xl font-bold">
              {B.planUsed} of {B.planTotal} used <span className="text-base font-medium text-muted">+ {B.packVideos} pack videos</span>
            </p>
          </div>
          <div className="text-right">
            <p className="flex items-center gap-1.5 text-sm text-muted"><CalendarDays size={14} aria-hidden /> Days of posts left</p>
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
        <p className="mt-2 text-sm text-muted">Plan videos reset on {B.renews}</p>
      </section>

      <section className={`${card} p-6`} aria-labelledby="packs">
        <h2 id="packs" className="text-lg font-bold">Buy more videos</h2>
        <div role="radiogroup" aria-labelledby="packs" className="mt-4 grid grid-cols-3 gap-3">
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
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await buyPack({ packId: pack });
              if (!r.ok) return setMsg(r.error);
              const priceId = checkout?.prices.packs[pack];
              if (!checkout || !priceId) return setMsg("Checkout isn't set up yet (demo)");
              try {
                await openCheckout(checkout, priceId, () => setMsg("Payment received. Your videos show up in a few seconds."));
              } catch {
                setMsg("Couldn't open checkout. Check your connection and try again.");
              }
            })
          }
          className={`${btn} mt-4 w-full`}
        >
          Buy {sel.videos} videos · ${sel.priceUsd}
        </button>
        <p className="mt-2 min-h-5 text-sm text-muted" role="status">{msg}</p>
      </section>

      <section className={`${card} p-6`} aria-labelledby="chg">
        <h2 id="chg" className="text-lg font-bold">Change plan</h2>
        <div className="mt-4 inline-flex rounded-xl border border-line p-1" role="radiogroup" aria-labelledby="chg">
          {(["cheap", "pro"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={plan === id}
              onClick={() => setPlan(id)}
              className={`rounded-lg px-5 py-2 text-sm font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-white ${plan === id ? "bg-white/10" : "text-muted"}`}
            >
              {PLANS[id].label} ${PLANS[id].priceMonthlyUsd}
            </button>
          ))}
        </div>
        <p className="mt-3 flex items-start gap-2 text-sm text-muted">
          <Check size={16} aria-hidden className="mt-0.5 shrink-0" />
          Changes are prorated: you only pay the difference for the days left in this month.
        </p>
        <button
          type="button"
          disabled={plan === B.plan || pending}
          onClick={() => start(async () => { const r = await changePlan({ plan }); setMsg(r.ok ? (checkout ? "Plan changed. It can take a few seconds to show." : "Plan changed (demo)") : r.error); })}
          className={`${btn} mt-4`}
        >
          Switch to {PLANS[plan].label}
        </button>
      </section>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <button
          type="button"
          disabled={pending || !checkout}
          onClick={() =>
            start(async () => {
              const r = await portalLink();
              if (r.ok) window.open(r.url, "_blank", "noopener");
              else setMsg(r.error);
            })
          }
          className="inline-flex items-center gap-1 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-40"
        >
          Payment method &amp; invoices <ArrowUpRight size={14} aria-hidden />
        </button>
        <Link href="/app/billing/cancel" className="text-muted underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-white">
          Cancel plan
        </Link>
      </div>
    </div>
  );
}
