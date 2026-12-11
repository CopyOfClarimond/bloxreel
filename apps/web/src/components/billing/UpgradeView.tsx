"use client";

import gsap from "gsap";
import { PLANS, pricePerVideo, type PlanId } from "@bloxreel/shared";
import { Check, Lock, ShieldCheck, Bell, MousePointerClick } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { confirmAdult } from "@/app/app/billing/actions";
import type { CheckoutCfg } from "./mock";
import { openCheckout } from "./paddle";
import PayButton from "./PayButton";
import Roll from "./Roll";

// No fake reviews: this renders nothing until real data is passed in.
type Proof = { quote: string; name: string; views?: string };

const card = "rounded-[20px] border border-line bg-surface shadow-card";
const SPOTS = ["-translate-x-[10%] translate-y-[60%]", "translate-x-[25%] translate-y-[180%]", "-translate-x-[5%] translate-y-[320%]", "translate-x-[30%] translate-y-[120%]", "translate-x-[5%] translate-y-[240%]"];
const OBJECTIONS = [
  ["Is it worth it?", "You see your own finished video before you pay a cent."],
  ["What if I forget to cancel?", "We email you 3 days before every renewal. No surprise charges."],
  ["Am I locked in?", "No contracts. Cancel in two clicks and keep posting until your month ends."],
];
const DOTS = ["bg-[#ff2e63]", "bg-[#ff4040]", "bg-[#c13584]"]; // TikTok, Shorts, Reels

export default function UpgradeView({ proof, checkout }: { proof?: Proof[]; checkout?: CheckoutCfg | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [yearly, setYearly] = useState(false);
  const [plan, setPlan] = useState<PlanId>("pro");
  const [adult, setAdult] = useState(false);
  const [spot, setSpot] = useState(0);
  const [msg, setMsg] = useState("");
  const cal = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setSpot((s) => (s + 1) % SPOTS.length), 2000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!cal.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const tw = gsap.from(cal.current.children, { scale: 0.6, opacity: 0, duration: 0.18, stagger: 0.015, ease: "back.out(2)" });
    return () => {
      tw.kill();
    };
  }, []);

  const ageRef = useRef<HTMLLabelElement>(null);
  // buttons stay clickable (Fitts); an unticked 18+ box is shown, not hidden behind a disabled button
  const pay = async () => {
    if (busy) return;
    if (!adult) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      ageRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
      ageRef.current?.querySelector("input")?.focus({ preventScroll: true });
      if (!reduce) gsap.fromTo(ageRef.current, { x: -6 }, { x: 0, duration: 0.4, ease: "elastic.out(1, 0.3)" });
      setMsg("Tick the box to continue");
      return;
    }
    const priceId = checkout?.prices[plan][yearly ? "yearly" : "monthly"];
    if (!checkout || !priceId) return setMsg("Checkout isn't set up yet (demo)");
    setBusy(true);
    setMsg("");
    try {
      const a = await confirmAdult(); // stores the 18+ timestamp before any payment
      if (!a.ok) return setMsg(a.error);
      await openCheckout(checkout, priceId, () => {
        setMsg("Payment received. Setting up your plan...");
        router.push("/app");
      });
    } catch {
      setMsg("Couldn't open checkout. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  const cta = (
    <PayButton onClick={() => void pay()} disabled={busy}>
      Start posting daily
    </PayButton>
  );
  const per = pricePerVideo(plan, yearly);

  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center gap-10 px-4 py-10 tabular-nums">
      <header className="text-center">
        <h1 className="font-display text-4xl font-extrabold sm:text-5xl">Post this and 29 more this month.</h1>
        <p className="mt-3 text-lg text-muted">Your game on TikTok, Shorts and Reels every day.</p>
      </header>

      <div className="relative aspect-[9/16] w-[280px] overflow-hidden rounded-[28px] border border-line shadow-card" aria-label="Your free video, preview">
        <div className="absolute inset-0 bg-gradient-to-b from-[#3b82f6] via-[#8b5cf6] to-[#111]" />
        <div className="absolute bottom-24 left-1/2 size-14 -translate-x-1/2 animate-bounce rounded-lg bg-[#f2c94c] motion-reduce:animate-none" aria-hidden />
        <span
          className={`absolute left-4 top-1/4 rounded-md bg-black/40 px-2 py-1 text-xs font-extrabold tracking-widest text-white/60 transition-transform duration-200 motion-reduce:transition-none ${SPOTS[spot]}`}
        >
          FREE PREVIEW
        </span>
        <div className="absolute inset-x-4 bottom-4 h-1 overflow-hidden rounded-full bg-white/20" aria-hidden>
          <div className="h-full w-full origin-left animate-[play_8s_linear_infinite] bg-white motion-reduce:animate-none" />
        </div>
        <style>{`@keyframes play{from{transform:scaleX(0)}to{transform:scaleX(1)}}`}</style>
      </div>
      {cta}

      <section className="w-full" aria-labelledby="next30">
        <h2 id="next30" className="mb-3 text-center text-lg font-bold">Your next 30 days</h2>
        <div ref={cal} className="mx-auto grid max-w-sm grid-cols-7 gap-1.5">
          {Array.from({ length: 30 }, (_, i) => (
            <div key={i} className={`flex aspect-square flex-col items-center justify-center gap-0.5 rounded-lg border text-[10px] ${i === 0 ? "border-accent text-accent" : "border-line text-muted"}`}>
              {i + 1}
              <span className="flex gap-0.5" aria-hidden>
                {DOTS.map((d) => (
                  <i key={d} className={`size-1 rounded-full ${d}`} />
                ))}
              </span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-center text-xs text-muted">One video a day on TikTok, Shorts and Reels. Today is highlighted.</p>
      </section>

      <section className="w-full" aria-labelledby="plans">
        <h2 id="plans" className="sr-only">Plans</h2>
        <div className="mx-auto mb-4 flex w-fit rounded-xl border border-line p-1" role="radiogroup" aria-label="Billing period">
          {[false, true].map((y) => (
            <button key={String(y)} type="button" role="radio" aria-checked={yearly === y} onClick={() => setYearly(y)} className={`rounded-lg px-5 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-white ${yearly === y ? "bg-white/10" : "text-muted"}`}>
              {y ? "Yearly · 2 months free" : "Monthly"}
            </button>
          ))}
        </div>
        <div role="radiogroup" aria-label="Plan" className="grid gap-3 sm:grid-cols-2">
          {(["cheap", "pro"] as const).map((id) => {
            const p = PLANS[id];
            const price = yearly ? p.priceYearlyUsd : p.priceMonthlyUsd;
            return (
              <button key={id} type="button" role="radio" aria-checked={plan === id} onClick={() => setPlan(id)} className={`${card} p-5 text-left transition-[transform,border-color] duration-150 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${plan === id ? "border-white" : ""}`}>
                <span className="flex items-center justify-between font-bold">
                  {p.label}
                  {id === "pro" && <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs">Most popular</span>}
                </span>
                <span className="mt-2 block text-4xl font-extrabold">
                  <Roll value={price} prefix="$" />
                  <span className="text-base font-medium text-muted">/{yearly ? "yr" : "mo"}</span>
                </span>
                <span className="mt-2 block text-sm text-muted">
                  {p.videosPerMonth} videos a month{p.aiVideosPerMonth ? ` · ${p.aiVideosPerMonth} with AI clips` : ""}
                </span>
                <span className="mt-1 block text-sm text-muted">
                  ≈ ${pricePerVideo(id, yearly).toFixed(2)} per video · editors often charge $25+ per short
                </span>
              </button>
            );
          })}
        </div>
        <p className="sr-only">Selected: {PLANS[plan].label}, about ${per.toFixed(2)} per video</p>

        <label ref={ageRef} id="age" className="mx-auto mt-6 flex w-fit cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" checked={adult} onChange={(e) => {
              setAdult(e.target.checked);
              setMsg("");
            }} className="size-5 accent-[var(--accent)]" />
          I&apos;m 18 or older
        </label>
        <div className="mt-4">{cta}</div>
        <p className="mt-3 min-h-5 text-center text-sm text-muted" role="status">{msg}</p>
      </section>

      {proof && proof.length > 0 && (
        <section className="grid w-full gap-3 sm:grid-cols-2" aria-label="Results">
          {proof.map((p) => (
            <figure key={p.name} className={`${card} p-5`}>
              <blockquote className="text-sm">&ldquo;{p.quote}&rdquo;</blockquote>
              <figcaption className="mt-2 text-xs text-muted">{p.name}{p.views ? ` · ${p.views} views` : ""}</figcaption>
            </figure>
          ))}
        </section>
      )}

      <section className="grid w-full gap-3 sm:grid-cols-3" aria-label="Questions">
        {OBJECTIONS.map(([q, a]) => (
          <div key={q} className={`${card} p-5`}>
            <h3 className="flex items-start gap-2 font-bold"><Check size={16} aria-hidden className="mt-1 shrink-0" />{q}</h3>
            <p className="mt-2 text-sm text-muted">{a}</p>
          </div>
        ))}
      </section>
      {cta}

      <ul className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-muted">
        <li className="flex items-center gap-1.5"><Lock size={14} aria-hidden /> Secure checkout by Paddle</li>
        <li className="flex items-center gap-1.5"><MousePointerClick size={14} aria-hidden /> Cancel in 2 clicks</li>
        <li className="flex items-center gap-1.5"><Bell size={14} aria-hidden /> Reminder before every renewal</li>
        <li className="flex items-center gap-1.5"><ShieldCheck size={14} aria-hidden /> Posts only what you approve</li>
      </ul>
    </div>
  );
}
