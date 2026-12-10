"use client";

import { useRef } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { Check, Gift } from "lucide-react";
import { SIGNUP_HREF } from "@/lib/site";
import CtaButton from "./CtaButton";
import ScrollWords from "./ScrollWords";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const STARTER = [
  "30 videos a month",
  "Posts to TikTok, YouTube Shorts & Reels",
  "Unlimited games",
  "Autopilot or approve each video",
  "Captions, music & sound effects",
  "Learns from your stats every week",
];
const PRO = ["30 videos a month", "10 AI cinematic hook videos", "Everything in Starter", "Priority rendering"];
const PACKS = ["+10 videos · $9", "+30 videos · $24", "+90 videos · $65"];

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

function Price({ n }: { n: number }) {
  return (
    <p className="mt-4 flex items-baseline gap-1.5">
      <span className="font-display text-[52px] font-black leading-none text-white">
        $<span data-price={n} className="inline-block min-w-[2ch] text-left tabular-nums">{n}</span>
      </span>
      <span className="text-[15px] text-muted">/month</span>
    </p>
  );
}

export default function Pricing() {
  const root = useRef<HTMLElement>(null);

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
          const to = Number(p.dataset.price);
          const o = { v: 0 };
          p.textContent = "0";
          gsap.to(o, {
            v: to,
            duration: 0.9,
            ease: "power2.out",
            snap: { v: 1 },
            onUpdate: () => void (p.textContent = String(o.v)),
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
    <section ref={root} id="pricing" className="mx-auto max-w-[1200px] px-6 py-20 md:py-[120px]">
      <style>{`
        @keyframes price-spin{to{transform:rotate(360deg)}}
        .price-spin{animation:price-spin 4s linear infinite}
        @media (prefers-reduced-motion: reduce){.price-spin{animation:none}}
      `}</style>
      <ScrollWords
        as="h2"
        text="Simple pricing. Cancel anytime."
        className="text-center font-display text-[clamp(32px,4vw,52px)] font-black leading-tight tracking-[-0.03em] text-white"
      />
      <p data-fade className="mx-auto mt-4 max-w-[560px] text-center text-[17px] text-muted">
        Pick a plan after your free video. Cancel anytime.
      </p>
      <p
        data-fade
        className="mx-auto mt-6 flex w-fit items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-[13px] font-bold text-white"
      >
        <Gift size={16} className="shrink-0" />
        Every plan starts with 1 free video — no card needed
      </p>

      <div data-plans className="mx-auto mt-14 grid max-w-[920px] grid-cols-1 gap-5 md:grid-cols-2" style={{ perspective: 1400 }}>
        <div data-plan="l" className="flex flex-col rounded-[24px] border border-line bg-surface p-7">
          <h3 className="text-[18px] font-extrabold text-white">Starter</h3>
          <Price n={29} />
          <p className="mt-2 text-[14px] text-muted">Real gameplay, edited and posted for you.</p>
          <Features items={STARTER} />
          <div className="mt-auto pt-8">
            <CtaButton href={`${SIGNUP_HREF}?plan=starter`} size="lg" variant="ghost" className="w-full justify-center">
              Choose Starter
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
            <div className="relative flex h-full flex-col overflow-hidden rounded-[23px] bg-surface p-7">
              <div
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-0 h-32"
                style={{ background: "radial-gradient(60% 100% at 50% 0%, rgba(255,255,255,.08), transparent)" }}
              />
              <span className="absolute right-5 top-5 rounded-full bg-white px-2.5 py-1 text-[11px] font-extrabold text-[#0A0A0A]">
                Most popular
              </span>
              <h3 className="relative text-[18px] font-extrabold text-white">Pro</h3>
              <Price n={49} />
              <p className="relative mt-2 text-[14px] text-muted">Everything in Starter, plus AI cinematic hooks.</p>
              <Features items={PRO} />
              <div className="relative mt-auto pt-8">
                <CtaButton href={`${SIGNUP_HREF}?plan=pro`} size="lg" className="w-full justify-center">
                  Choose Pro
                </CtaButton>
              </div>
            </div>
          </div>
        </div>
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
