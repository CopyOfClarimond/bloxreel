"use client";

import { useEffect, useRef, useState } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { BellRing, Check, ChevronDown, Gift, MousePointerClick, ShieldCheck } from "lucide-react";
import { PLANS, PACKS as PACK_DATA, pricePerVideo } from "@bloxreel/shared";
import { SIGNUP_HREF } from "@/lib/site";
import CtaButton from "./CtaButton";
import ScrollWords from "./ScrollWords";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const STARTER = [
  "30 videos a month, posted for you",
  "TikTok, YouTube Shorts and Reels",
  "Unlimited games",
  "Gets better every week from your stats",
];
const PRO = ["Everything in Starter", "10 of your videos upgraded with an AI cinematic intro", "Made to stop the scroll in the first second", "Priority rendering"];
const TRUST = [
  [ShieldCheck, "Secure checkout by Paddle"],
  [MousePointerClick, "Cancel in 2 clicks"],
  [BellRing, "Reminder 3 days before every renewal"],
  [Gift, "First video free"],
] as const;
const OBJECTIONS = [
  ["Is it worth it?", "You see your own finished video before you pay a cent."],
  ["What if I forget to cancel?", "We email you 3 days before every renewal. No surprise charges."],
  ["Am I locked in?", "No contracts. Cancel in two clicks and keep posting until your month ends."],
];
const Y = true;
const N = false;
const COMPARE: [string, string | boolean, string | boolean][] = [
  ["Video quality", "Gameplay edits", "Gameplay edits + AI cinematic intros"],
  ["Videos per month", "30", "30"],
  ["AI cinematic hook videos", N, "10"],
  ["Platforms", "TikTok, Shorts, Reels", "TikTok, Shorts, Reels"],
  ["Games", "Unlimited", "Unlimited"],
  ["Approve or autopilot", Y, Y],
  ["Captions, music, sound effects", Y, Y],
  ["Weekly learning from your stats", Y, Y],
  ["Priority rendering", N, Y],
];
const PACKS = PACK_DATA.map((p) => `+${p.videos} videos · $${p.priceUsd}`);

function Features({ items }: { items: string[] }) {
  return (
    <ul className="mt-6 flex flex-col gap-3">
      {items.map((f) => (
        <li key={f} className="flex items-start gap-2.5 text-[14px] text-white/90">
          <Check size={16} className="mt-0.5 shrink-0 text-white/80" />
          {f}
        </li>
      ))}
    </ul>
  );
}

function Price({ m, y, billed, yearly }: { m: number; y: number; billed: number; yearly: boolean }) {
  return (
    <>
      <p className="mt-4 flex items-baseline gap-1.5">
        <span className="font-display text-[52px] font-black leading-none text-white">
          $<span data-price data-m={m} data-y={y} className="inline-block min-w-[2ch] text-left tabular-nums" dangerouslySetInnerHTML={{ __html: String(m) }} />
        </span>
        <span className="text-[15px] text-muted">/month</span>
      </p>
      <p className="mt-1 text-[13px] tabular-nums text-muted">{yearly ? `Billed $${billed} yearly` : "Billed monthly"}</p>
    </>
  );
}

function Cell({ v }: { v: string | boolean }) {
  if (v === true) return <Check size={16} aria-label="Included" />;
  if (v === false) return <span className="text-muted" aria-label="Not included">—</span>;
  return <>{v}</>;
}

export default function Pricing() {
  const root = useRef<HTMLElement>(null);
  const [yearly, setYearly] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const btns = useRef<(HTMLButtonElement | null)[]>([]);
  const cur = useRef(false);
  const placed = useRef(false);
  const priced = useRef(false);

  const place = (animate: boolean) => {
    const b = btns.current[cur.current ? 1 : 0];
    if (!b || !pill.current) return;
    const vars = { x: b.offsetLeft, width: b.offsetWidth };
    if (animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.to(pill.current, { ...vars, duration: 0.35, ease: "back.out(1.6)" });
    } else gsap.set(pill.current, vars);
  };

  useEffect(() => {
    cur.current = yearly;
    place(placed.current);
    placed.current = true;
  }, [yearly]);

  useEffect(() => {
    if (!group.current) return;
    const ro = new ResizeObserver(() => place(false));
    ro.observe(group.current);
    return () => ro.disconnect();
  }, []);

  useGSAP(
    () => {
      if (!priced.current) {
        priced.current = true;
        return;
      }
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      root.current?.querySelectorAll<HTMLElement>("[data-price]").forEach((p) => {
        const to = Number(yearly ? p.dataset.y : p.dataset.m);
        gsap.killTweensOf(p);
        if (reduce) return void (p.textContent = String(to));
        gsap.to(p, { innerText: to, duration: 0.5, ease: "power3.out", snap: { innerText: 1 } });
        gsap.fromTo(p, { filter: "blur(4px)" }, { filter: "blur(0px)", duration: 0.3, clearProps: "filter" });
      });
    },
    { scope: root, dependencies: [yearly] },
  );

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add({ motion: "(prefers-reduced-motion: no-preference)", reduce: "(prefers-reduced-motion: reduce)" }, (ctx) => {
        if (!ctx.conditions?.motion) return;
        const el = root.current;
        if (!el) return;
        const grid = el.querySelector<HTMLElement>("[data-plans]");

        gsap.from(el.querySelectorAll("[data-fade]"), {
          y: 30,
          opacity: 0,
          duration: 0.6,
          ease: "power3.out",
          stagger: 0.08,
          scrollTrigger: { trigger: el, start: "top 85%", once: true },
        });

        const scrub = { trigger: grid, start: "top 85%", end: "top 45%", scrub: 1 };
        gsap.from("[data-plan=l]", { x: -120, rotateY: 18, opacity: 0, ease: "none", scrollTrigger: scrub });
        gsap.from("[data-plan=r]", { x: 120, rotateY: -18, opacity: 0, ease: "none", scrollTrigger: scrub });

        el.querySelectorAll<HTMLElement>("[data-price]").forEach((p) => {
          const to = Number(p.dataset.m);
          p.textContent = "0";
          gsap.to(p, {
            innerText: to,
            duration: 0.9,
            ease: "power2.out",
            snap: { innerText: 1 },
            scrollTrigger: { trigger: grid, start: "top 70%", once: true },
          });
        });

        gsap.from(el.querySelectorAll("[data-pack]"), {
          scale: 0.8,
          opacity: 0,
          duration: 0.4,
          stagger: 0.1,
          ease: "back.out(2)",
          scrollTrigger: { trigger: "[data-packs]", start: "top 88%", once: true },
        });
      });
    },
    { scope: root },
  );

  return (
    <section ref={root} id="pricing" className="mx-auto max-w-[1200px] overflow-x-clip px-6 py-20 md:py-[120px]">
      <style>{`
        @keyframes price-spin{to{transform:rotate(360deg)}}
        .price-spin{animation:price-spin 4s linear infinite}
        .cmp details::details-content{block-size:0;overflow:hidden;transition:block-size .25s ease,content-visibility .25s allow-discrete}
        .cmp details[open]::details-content{block-size:auto}
        .cmp details[open] .cmp-chev{transform:rotate(180deg)}
        .cmp summary::-webkit-details-marker{display:none}
        @media (prefers-reduced-motion: reduce){.price-spin{animation:none}}
      `}</style>
      <ScrollWords
        as="h2"
        text="Players on autopilot."
        className="text-center font-display text-[clamp(32px,4vw,52px)] font-black leading-tight tracking-[-0.03em] text-white"
      />
      <p data-fade className="mx-auto mt-4 max-w-[560px] text-center text-[17px] text-muted">
        One video a day on TikTok, Shorts and Reels, made from your real gameplay.
      </p>
      <p
        data-fade
        className="mx-auto mt-6 flex w-fit items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-[13px] font-bold text-white"
      >
        <Gift size={16} className="shrink-0" />
        Your first video is free. No card needed.
      </p>

      <div data-fade className="mt-6 flex justify-center">
        <div ref={group} role="radiogroup" aria-label="Billing period" className="relative inline-flex rounded-full border border-line bg-surface p-1">
          <span ref={pill} aria-hidden className="absolute inset-y-1 left-0 rounded-full bg-white" />
          {(["Monthly", "Yearly"] as const).map((l, i) => (
            <button
              key={l}
              ref={(el) => void (btns.current[i] = el)}
              type="button"
              role="radio"
              aria-checked={yearly === (i === 1)}
              onClick={() => setYearly(i === 1)}
              className={`relative z-10 rounded-full px-4 py-2 text-[14px] font-bold transition-colors duration-150 ${yearly === (i === 1) ? "text-black" : "text-muted"}`}
            >
              {l}
              {i === 1 && (
                <span className="ml-1.5 rounded-full bg-accent px-2 py-0.5 text-[11px] font-extrabold text-accent-ink">2 months free</span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div data-plans className="mx-auto mt-14 grid max-w-[920px] grid-cols-1 gap-5 md:grid-cols-2" style={{ perspective: 1400 }}>
        <div data-plan="l" className="flex flex-col rounded-[24px] border border-line bg-surface p-7 shadow-card">
          <h3 className="text-[18px] font-extrabold text-white">Starter</h3>
          <Price m={PLANS.cheap.priceMonthlyUsd} y={Math.floor(PLANS.cheap.priceYearlyUsd / 12)} billed={PLANS.cheap.priceYearlyUsd} yearly={yearly} />
          <p className="mt-2 text-[14px] text-muted">Real gameplay clips, edited and posted for you.</p>
          <p className="mt-2 text-[13px] tabular-nums text-white/80">
            ≈ ${pricePerVideo("cheap", yearly).toFixed(2)} per video · editors often charge $25+ per short
          </p>
          <Features items={STARTER} />
          <div className="mt-auto pt-8">
            <CtaButton href={`${SIGNUP_HREF}?plan=starter${yearly ? "&billing=yearly" : ""}`} size="lg" variant="ghost" className="w-full justify-center">
              Start free with Starter
            </CtaButton>
          </div>
        </div>

        <div data-plan="r" className="md:-translate-y-2">
          <div
            className="relative h-full overflow-hidden rounded-[24px] p-px"
            style={{ background: "linear-gradient(180deg, rgba(255,255,255,.35), rgba(255,255,255,.04))" }}
          >
            <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div
                className="price-spin aspect-square w-[250%] shrink-0"
                style={{ background: "conic-gradient(from 0deg, transparent 0 70%, rgba(255,255,255,.5) 90%, transparent 100%)" }}
              />
            </div>
            <div className="relative flex h-full flex-col overflow-hidden rounded-[23px] bg-surface p-7 shadow-card">
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 h-32"
                style={{ background: "radial-gradient(60% 100% at 50% 0%, rgba(255,255,255,.08), transparent)" }}
              />
              <span className="absolute right-5 top-5 rounded-full bg-white px-2.5 py-1 text-[11px] font-extrabold text-[#0A0A0A]">
                Most popular
              </span>
              <h3 className="relative text-[18px] font-extrabold text-white">Pro</h3>
              <Price m={PLANS.pro.priceMonthlyUsd} y={Math.floor(PLANS.pro.priceYearlyUsd / 12)} billed={PLANS.pro.priceYearlyUsd} yearly={yearly} />
              <p className="relative mt-2 text-[14px] font-bold text-white">Better videos, not just more videos.</p>
              <p className="relative mt-2 text-[13px] text-white/80">
                Same 30 videos, 10 of them get a Hollywood-style AI intro.{" "}
                <a href="#examples" className="font-bold text-white underline underline-offset-2">See one</a>
              </p>
              <Features items={PRO} />
              <div className="relative mt-auto pt-8">
                <CtaButton href={`${SIGNUP_HREF}?plan=pro${yearly ? "&billing=yearly" : ""}`} size="lg" className="w-full justify-center">
                  Start free with Pro
                </CtaButton>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div data-fade className="mt-6 flex flex-wrap justify-center gap-x-6 gap-y-2 text-[13px] text-muted">
        {TRUST.map(([Icon, t]) => (
          <span key={t} className="inline-flex items-center gap-1.5">
            <Icon size={14} aria-hidden />
            {t}
          </span>
        ))}
      </div>

      <div data-fade className="mx-auto mt-10 grid max-w-[920px] gap-4 md:grid-cols-3">
        {OBJECTIONS.map(([q, a]) => (
          <div key={q} className="rounded-[20px] border border-line bg-surface p-5 shadow-card">
            <p className="text-[15px] font-extrabold text-white">{q}</p>
            <p className="mt-1.5 text-[14px] text-muted">{a}</p>
          </div>
        ))}
      </div>

      <div data-fade className="cmp mx-auto mt-6 max-w-[920px]">
        <details className="border-b border-line py-4" style={{ interpolateSize: "allow-keywords" } as React.CSSProperties}>
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[14px] font-bold text-white">
            Compare plans
            <ChevronDown size={18} aria-hidden className="cmp-chev shrink-0 transition-transform duration-200" />
          </summary>
          <table className="mt-3 w-full text-left text-[14px] tabular-nums">
            <thead>
              <tr>
                <th className="py-3 font-semibold text-muted">Feature</th>
                <th className="py-3 font-semibold text-muted">Starter</th>
                <th className="py-3 font-semibold text-muted">Pro</th>
              </tr>
            </thead>
            <tbody>
              {COMPARE.map(([f, a, b]) => (
                <tr key={f} className="border-t border-line text-white">
                  <td className="py-3 pr-3">{f}</td>
                  <td className="py-3 pr-3">
                    <Cell v={a} />
                  </td>
                  <td className="py-3">
                    <Cell v={b} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </div>

      <div
        data-fade
        className="mx-auto mt-5 flex max-w-[920px] flex-wrap items-center justify-between gap-4 rounded-[20px] border border-line bg-surface p-5"
      >
        <div className="max-w-[420px]">
          <p className="text-[16px] font-extrabold text-white">Need more videos?</p>
          <p className="mt-1 text-[13px] text-muted">
            Add video packs anytime. Plan videos are used first, packs don&apos;t expire while you&apos;re subscribed.
          </p>
        </div>
        <div data-packs className="flex flex-wrap gap-2.5">
          {PACKS.map((p) => (
            <span key={p} className="transition-transform duration-200 hover:-translate-y-[3px]">
              <span data-pack className="block rounded-[12px] border border-line px-3.5 py-2.5 text-[14px] font-bold text-white">
                {p}
              </span>
            </span>
          ))}
        </div>
      </div>
      <p data-fade className="mt-6 text-center text-[12px] text-muted">
        Prices in USD. Taxes may apply. You must be 18+ to subscribe.
      </p>
    </section>
  );
}
