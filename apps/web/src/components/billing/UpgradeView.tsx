"use client";

import gsap from "gsap";
import { FREE, PLAN_IDS, PLANS, pricePerVideo, type PlanId } from "@bloxreel/shared";
import { gamesText } from "@/lib/data/plan";
import { Check, Lock, ShieldCheck, Bell, MousePointerClick } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { confirmAdult } from "@/app/app/billing/actions";
import type { CheckoutCfg } from "./mock";
import { freeVideoState } from "@/components/dash/freeVideo";
import VideoPlayer from "@/components/dash/VideoPlayer";
import { arrowKeys } from "@/lib/arrowKeys";
import { useDashboard } from "@/lib/data/store";
import { isDemo } from "@/lib/env";
import { openCheckout, refreshAfterPayment } from "./paddle";
import PayButton from "./PayButton";

// No fake reviews: this renders nothing until real data is passed in.
type Proof = { quote: string; name: string; views?: string };

const card = "rounded-[20px] border border-line bg-surface shadow-card";
const SPOTS = ["-translate-x-[10%] translate-y-[60%]", "translate-x-[25%] translate-y-[180%]", "-translate-x-[5%] translate-y-[320%]", "translate-x-[30%] translate-y-[120%]", "translate-x-[5%] translate-y-[240%]"];
const OBJECTIONS = [
  ["Is it worth it?", "You see finished videos of your own game before you pay anything."],
  ["What if I forget to cancel?", "We email you 3 days before every renewal, so a charge never comes as a surprise."],
  ["Can I get a refund?", "If a video fails to generate, its credit comes back by itself. Payment refunds follow our Refund Policy. You can cancel online anytime and keep your plan until the period ends."],
];
const FOR: Record<PlanId, string> = { cheap: "One video a day", pro: "Two videos a day", studio: "Several games, each on its own channels" };
const DOTS = ["bg-[#ff2e63]", "bg-[#ff4040]", "bg-[#c13584]"]; // TikTok, Shorts, Reels

export default function UpgradeView({ proof, checkout, initialPlan = "cheap", initialYearly = false }: { proof?: Proof[]; checkout?: CheckoutCfg | null; initialPlan?: PlanId; initialYearly?: boolean }) {
  const router = useRouter();
  const { reload, videos, status } = useDashboard();
  const trial = freeVideoState(videos);
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState(false);
  const own = isDemo || trial?.state === "ready"; // their own finished video is on the page
  const [yearly, setYearly] = useState(initialYearly);
  const [plan, setPlan] = useState<PlanId>(initialPlan);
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
    if (busy || paid) return;
    if (!adult) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      ageRef.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
      ageRef.current?.querySelector("input")?.focus({ preventScroll: true });
      if (!reduce) gsap.fromTo(ageRef.current, { x: -6 }, { x: 0, duration: 0.4, ease: "elastic.out(1, 0.3)" });
      setMsg("Tick the box to continue");
      return;
    }
    const priceId = checkout?.prices[plan][yearly ? "yearly" : "monthly"];
    if (checkout && !priceId && plan !== "cheap") return setMsg(`${PLANS[plan].label} can't be bought right now. Nothing was charged.`);
    if (!checkout || !priceId) return setMsg("Payments aren't switched on yet. Nothing was charged.");
    setBusy(true);
    setMsg("");
    try {
      const a = await confirmAdult(); // stores the 18+ timestamp before any payment
      if (!a.ok) return setMsg(a.error);
      await openCheckout(checkout, priceId, () => {
        setPaid(true); // no second checkout while the plan is on its way
        toast.success("Payment received. Setting up your plan. It shows up in a few seconds.");
        refreshAfterPayment(() => reload(true));
        router.push("/app");
      });
    } catch {
      setMsg("Couldn't open checkout. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  const cta = (
    <PayButton onClick={() => void pay()} disabled={busy || paid}>
      {busy ? "Opening checkout…" : "Start posting daily"}
    </PayButton>
  );
  const n = PLANS[plan].videosPerMonth;

  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center gap-10 px-4 py-10 tabular-nums">
      <header className="text-center">
        <h1 className="font-display text-4xl font-extrabold sm:text-5xl">{own ? `Post this and ${n - 1} more this month.` : `Get ${n} videos this month.`}</h1>
        <p className="mt-3 text-lg text-muted">Your game on TikTok, Shorts and Reels every day.</p>
        {status === "ready" && !videos.length && (
          <p className="mt-3 text-sm text-muted">Want to see one first? <Link href="/app/start" className="font-semibold text-text underline underline-offset-2">Make {FREE.videos} free videos</Link>.</p>
        )}
      </header>

      {trial?.state === "ready" && (
        <div className="w-[280px] overflow-hidden rounded-[28px] border border-line shadow-card"><VideoPlayer video={trial.video} /></div>
      )}
      {isDemo && (
      <div className="relative aspect-[9/16] w-[280px] overflow-hidden rounded-[28px] border border-line shadow-card" role="img" aria-label="Your free video, preview">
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
      )}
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
        <p className="mt-2 text-center text-xs text-muted">{n === 30 ? "One video" : `${n / 30} videos`} a day on TikTok, Shorts and Reels{plan === "studio" ? ", spread over your games" : ""}. Today is highlighted.</p>
      </section>

      <section className="w-full" aria-labelledby="plans">
        <h2 id="plans" className="sr-only">Plans</h2>
        <div className="mx-auto mb-4 flex w-fit rounded-xl border border-line p-1" role="radiogroup" onKeyDown={arrowKeys} aria-label="Billing period">
          {[false, true].map((y) => (
            <button key={String(y)} type="button" role="radio" aria-checked={yearly === y} onClick={() => setYearly(y)} className={`rounded-lg px-5 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-white ${yearly === y ? "bg-white/10" : "text-muted"}`}>
              {y ? "Yearly · 2 months free" : "Monthly"}
            </button>
          ))}
        </div>
        <div role="radiogroup" onKeyDown={arrowKeys} aria-label="Plan" className="grid gap-3 sm:grid-cols-3">
          {PLAN_IDS.map((id) => {
            const p = PLANS[id];
            const price = yearly ? p.priceYearlyUsd : p.priceMonthlyUsd;
            return (
              <button key={id} type="button" role="radio" aria-checked={plan === id} onClick={() => setPlan(id)} className={`${card} flex flex-col p-5 text-left transition-[transform,border-color] duration-150 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${plan === id ? "!border-white" : ""}`}>
                <span className="flex flex-wrap items-center justify-between gap-1 font-bold">
                  {p.label}
                  {id === "pro" && <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs">Recommended</span>}
                </span>
                <span className="mt-2 block text-5xl font-extrabold sm:text-4xl md:text-5xl">
                  ${price}
                  <span className="text-base font-medium text-muted">/{yearly ? "yr" : "mo"}</span>
                </span>
                <span className="mt-2 block text-sm text-muted">
                  {yearly ? <strong className="block font-bold text-accent">You save ${p.priceMonthlyUsd * 12 - p.priceYearlyUsd} a year</strong> : <span className="block">Billed monthly</span>}
                  {id === "studio" ? "Twice the videos of Pro" : `≈ $${pricePerVideo(id, yearly).toFixed(2)} per finished video`}
                </span>
                <span className="mt-3 block text-sm font-semibold">{FOR[id]}</span>
                {[`${p.videosPerMonth} videos a month`, gamesText(p.maxGames), p.socialSets > 1 ? "2 sets of accounts (6 channels)" : "TikTok, Shorts and Reels", p.aiVideosPerMonth ? `${p.aiVideosPerMonth} AI intros a month` : "Intro template"].map((t) => (
                  <span key={t} className="mt-1.5 flex items-start gap-1.5 text-sm text-muted"><Check size={14} aria-hidden className="mt-[3px] shrink-0" />{t}</span>
                ))}
              </button>
            );
          })}
        </div>
        <p className="sr-only">Selected: {PLANS[plan].label}, {n} videos a month</p>

        <label ref={ageRef} id="age" className="mx-auto mt-6 flex w-fit cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" required aria-invalid={msg.startsWith("Tick")} aria-describedby="pay-msg" checked={adult} onChange={(e) => {
              setAdult(e.target.checked);
              setMsg("");
            }} className="size-5 accent-[var(--accent)]" />
          I&apos;m 18 or older
        </label>
        <div className="mt-4">{cta}</div>
        <p className="mt-3 text-center text-sm text-muted">
          {PLANS[plan].label}: ${yearly ? `${PLANS[plan].priceYearlyUsd} a year` : `${PLANS[plan].priceMonthlyUsd} a month`}, plus tax where it applies. Renews by itself until you cancel. See our{" "}
          <a href="/terms" className="underline underline-offset-2">Terms</a> and <a href="/refunds" className="underline underline-offset-2">Refund Policy</a>.
        </p>
        <p className="mt-2 min-h-5 text-center text-sm text-white" id="pay-msg" role="status">
          {msg}
          {msg.startsWith("You already have a plan") && <> <Link href="/app/billing" className="font-semibold underline underline-offset-2">Go to Billing</Link></>}
        </p>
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
        <li className="flex items-center gap-1.5"><MousePointerClick size={14} aria-hidden /> Cancel online anytime</li>
        <li className="flex items-center gap-1.5"><Bell size={14} aria-hidden /> Email 3 days before every renewal</li>
        <li className="flex items-center gap-1.5"><ShieldCheck size={14} aria-hidden /> You approve posts, unless you turn on autopilot</li>
      </ul>
    </div>
  );
}
