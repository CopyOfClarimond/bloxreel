"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { BellRing, Check, ChevronDown, Gift, MousePointerClick, ShieldCheck } from "lucide-react";
import { FREE, PLAN_IDS, PLANS, PACKS as PACK_DATA, pricePerVideo, type PlanId } from "@bloxreel/shared";
import { arrowKeys } from "@/lib/arrowKeys";
import { SIGNUP_HREF } from "@/lib/site";
import CtaButton from "./CtaButton";
import ScrollWords from "./ScrollWords";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const { cheap, pro, studio } = PLANS;
/** In the order of the columns. `pitch` is who it is for and what they get out of it. */
const CARDS: Record<PlanId, { pitch: string; items: string[] }> = {
  cheap: {
    pitch: "Your game shows up every day while you build.",
    items: [
      `${cheap.videosPerMonth} videos a month: one a day`,
      "Posted for you to TikTok, YouTube Shorts and Reels",
      `Up to ${cheap.maxGames} games share the videos`,
      "Each batch is planned from what worked before",
      "Intro template with your game's name, if you want one",
    ],
  },
  pro: {
    pitch: "Two chances a day to be seen, for less per video.",
    items: [
      `${pro.videosPerMonth} videos a month: two a day`,
      `${pro.aiVideosPerMonth} of them open with a 3-second AI intro made from a picture of your own game`,
      `Up to ${pro.maxGames} games share the videos`,
      "Everything in Starter",
    ],
  },
  studio: {
    pitch: "For studios with several games, each on its own channels.",
    items: [
      `${studio.videosPerMonth} videos a month: four a day`,
      "Unlimited games share the videos",
      `${studio.socialSets} sets of accounts (${studio.socialSets * 3} channels). Each game picks its set`,
      `${studio.aiVideosPerMonth} AI intros a month`,
      "Everything in Pro",
    ],
  },
};
const FREE_ITEMS = [
  `${FREE.videos} videos of your own game, in total`,
  "Watch and download them for 7 days",
  "With a watermark, and not posted for you",
  `${FREE.maxGames} game`,
];
const TRUST = [
  [Gift, `${FREE.videos} videos free, no card`],
  [ShieldCheck, "Secure checkout by Paddle"],
  [BellRing, "Email 3 days before every renewal"],
  [MousePointerClick, "Cancel online anytime"],
] as const;
// Every answer here must match what the code does (reminder job, credit refund, cancel at period end).
const OBJECTIONS: [string, ReactNode][] = [
  ["Is it worth it?", "Judge it on your own game. You watch 3 finished videos before you pay anything."],
  [
    "Can I get a refund?",
    <>
      The first 3 videos cost nothing, so you know what you are buying. If a video fails to generate, its credit comes back by itself. Payment
      refunds follow our{" "}
      <a href="/refunds" className="font-semibold text-white underline underline-offset-2">
        Refund Policy
      </a>
      .
    </>,
  ],
  ["What if I forget to cancel?", "We email you 3 days before every renewal, so a charge never comes as a surprise."],
];
const Y = true;
const N = false;
const COMPARE: [string, ...(string | boolean)[]][] = [
  ["Videos", `${FREE.videos} in total`, ...PLAN_IDS.map((id) => `${PLANS[id].videosPerMonth} a month`)],
  ["Games that share them", String(FREE.maxGames), `Up to ${cheap.maxGames}`, `Up to ${pro.maxGames}`, "Unlimited"],
  ["Posting", "Download only", "TikTok, Shorts, Reels", "TikTok, Shorts, Reels", "TikTok, Shorts, Reels"],
  ["Connected accounts", N, "3", "3", "6 (2 sets)"],
  ["AI intros made from your game", N, N, `${pro.aiVideosPerMonth} a month`, `${studio.aiVideosPerMonth} a month`],
  ["Intro template (title with your game's name)", N, Y, Y, Y],
  ["Without watermark", N, Y, Y, Y],
  ["Captions, music, sound effects", Y, Y, Y, Y],
  ["Approve or autopilot", N, Y, Y, Y],
  ["Learns from your stats", N, Y, Y, Y],
  ["Extra video packs", N, Y, Y, Y],
];
const PACKS = PACK_DATA.map((p) => `+${p.videos} videos · $${p.priceUsd}`);

function Features({ items }: { items: string[] }) {
  return (
    <ul className="mt-5 flex flex-col gap-2.5">
      {items.map((f) => (
        <li key={f} className="flex items-start gap-2.5 text-[14px] text-white/90">
          <Check size={16} aria-hidden className="mt-0.5 shrink-0 text-white/80" />
          {f}
        </li>
      ))}
    </ul>
  );
}

const usd = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

function Price({ plan, yearly }: { plan: PlanId; yearly: boolean }) {
  const { priceMonthlyUsd: m, priceYearlyUsd: y } = PLANS[plan];
  return (
    <>
      <p className="mt-4 flex flex-wrap items-baseline gap-x-1.5">
        <span className="font-display text-[52px] font-black xl:text-[46px] 2xl:text-[52px] leading-none text-white">
          $<span data-price data-m={m} data-y={usd(y / 12)} className="inline-block min-w-[2ch] text-left tabular-nums" dangerouslySetInnerHTML={{ __html: String(m) }} />
        </span>
        <span className="text-[16px] text-muted">/month</span>
      </p>
      <p className="mt-2 text-[14px] tabular-nums text-muted">
        {yearly ? (
          <>
            ${y} once a year. <strong className="font-bold text-accent">You save ${m * 12 - y}.</strong>
          </>
        ) : (
          "Billed monthly"
        )}
      </p>
    </>
  );
}

function Pay({ plan, yearly }: { plan: PlanId; yearly: boolean }) {
  const { label, priceMonthlyUsd: m, priceYearlyUsd: y } = PLANS[plan];
  return (
    <div className="relative mt-auto pt-8">
      <CtaButton
        href={`${SIGNUP_HREF}?plan=${PLANS[plan].label.toLowerCase()}${yearly ? "&billing=yearly" : ""}`}
        size="lg"
        variant={plan === "pro" ? "primary" : "ghost"}
        className="w-full justify-center !px-4 !py-5 !text-[17px]"
      >
        Start free with {label}
      </CtaButton>
      <p className="mt-3 text-center text-[13px] tabular-nums text-muted">
        3 free videos first. Pay ${yearly ? `${y} a year` : `${m} a month`} only if you like them.
      </p>
    </div>
  );
}

function PlanCard({ plan, yearly }: { plan: PlanId; yearly: boolean }) {
  const best = plan === "pro";
  const body = (
    <>
      <h3 className="relative text-[18px] font-extrabold text-white">{PLANS[plan].label}</h3>
      <Price plan={plan} yearly={yearly} />
      <p className="relative mt-1 text-[14px] font-bold tabular-nums text-white">≈ ${pricePerVideo(plan, yearly).toFixed(2)} per finished video</p>
      <p className="relative mt-3 text-[14px] text-muted">{CARDS[plan].pitch}</p>
      <Features items={CARDS[plan].items} />
      <Pay plan={plan} yearly={yearly} />
    </>
  );
  if (!best) return <div data-plan={plan === "cheap" ? "l" : "r"} className="relative flex flex-col rounded-[24px] border border-line bg-surface p-6 shadow-card">{body}</div>;
  return (
    <div data-plan="r" className="xl:-my-4">
      <div className="relative h-full overflow-hidden rounded-[24px] p-[2px]" style={{ background: "linear-gradient(180deg, rgba(255,255,255,.55), rgba(255,255,255,.12))" }}>
        <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div
            className="price-spin aspect-square w-[250%] shrink-0"
            style={{ background: "conic-gradient(from 0deg, transparent 0 70%, rgba(255,255,255,.5) 90%, transparent 100%)" }}
          />
        </div>
        <div className="relative flex h-full flex-col overflow-hidden rounded-[22px] bg-surface p-6 shadow-card xl:py-10">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-40"
            style={{ background: "radial-gradient(70% 100% at 50% 0%, rgba(255,255,255,.13), transparent)" }}
          />
          <span className="absolute right-5 top-5 rounded-full bg-white px-2.5 py-1 text-[11px] font-extrabold text-[#0A0A0A] xl:top-9">Recommended</span>
          {body}
        </div>
      </div>
    </div>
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
        if (reduce) return void (p.textContent = usd(to));
        gsap.to(p, { innerText: to, duration: 0.5, ease: "power3.out", snap: { innerText: to % 1 ? 0.01 : 1 }, onComplete: () => void (p.textContent = usd(to)) });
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
        text="A new short every day."
        className="text-center font-display text-[clamp(32px,4vw,52px)] font-black leading-tight tracking-[-0.03em] text-white"
      />
      <p data-fade className="mx-auto mt-4 max-w-[560px] text-center text-[17px] text-muted">
        Your game gets a new video every day. You get your evenings back for building.
      </p>
      <p
        data-fade
        className="mx-auto mt-6 flex w-fit items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-[13px] font-bold text-white"
      >
        <Gift size={16} className="shrink-0" />
        Your first 3 videos are free. No card needed.
      </p>

      <div data-fade className="mt-6 flex justify-center">
        <div ref={group} role="radiogroup" onKeyDown={arrowKeys} aria-label="Billing period" className="relative inline-flex rounded-full border border-line bg-surface p-1">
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

      <div data-plans className="mx-auto mt-14 grid max-w-[520px] grid-cols-1 gap-5 md:max-w-none md:grid-cols-2 xl:grid-cols-[0.86fr_1fr_1.12fr_1fr] xl:gap-4" style={{ perspective: 1400 }}>
        <div data-plan="l" className="relative flex flex-col rounded-[24px] border border-line p-6">
          <h3 className="text-[18px] font-extrabold text-white">Free</h3>
          <p className="mt-4 flex items-baseline gap-1.5 font-display text-[52px] font-black leading-none text-white xl:text-[46px] 2xl:text-[52px]">$0</p>
          <p className="mt-2 text-[14px] text-muted">No card needed</p>
          <p className="mt-3 text-[14px] text-muted xl:mt-[33px]">See what your game looks like as a short.</p>
          <Features items={FREE_ITEMS} />
          <div className="relative mt-auto pt-8">
            <CtaButton href={SIGNUP_HREF} size="lg" variant="ghost" className="w-full justify-center !px-4 !py-5 !text-[17px]">
              Make {FREE.videos} free videos
            </CtaButton>
            <p className="mt-3 text-center text-[13px] text-muted xl:min-h-[2lh]">Pick a plan later, or never.</p>
          </div>
        </div>
        {PLAN_IDS.map((id) => <PlanCard key={id} plan={id} yearly={yearly} />)}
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
          {/* scrolls sideways on phones; focusable so the keyboard can scroll it too */}
          <div tabIndex={0} role="region" aria-label="Compare plans" className="mt-3 overflow-x-auto focus-visible:outline-2 focus-visible:outline-white">
            <table className="w-full min-w-[680px] text-left text-[14px] tabular-nums">
              <thead>
                <tr>
                  {["Feature", "Free", ...PLAN_IDS.map((id) => PLANS[id].label)].map((h, i) => (
                    <th key={h} scope="col" className={`py-3 pr-3 font-semibold text-muted ${i ? "" : "sticky left-0 w-[26%] bg-bg"}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {COMPARE.map(([f, ...cells]) => (
                  <tr key={String(f)} className="border-t border-line text-white">
                    <th scope="row" className="sticky left-0 bg-bg py-3 pr-3 font-normal">{f}</th>
                    {cells.map((v, i) => <td key={i} className="py-3 pr-3"><Cell v={v} /></td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>

      <div
        data-fade
        className="mx-auto mt-5 flex max-w-[920px] flex-wrap items-center justify-between gap-4 rounded-[20px] border border-line bg-surface p-5"
      >
        <div className="max-w-[420px]">
          <p className="text-[16px] font-extrabold text-white">Need more videos?</p>
          <p className="mt-1 text-[13px] text-muted">
            Add video packs to any plan. Plan videos are used first. Pack videos don&apos;t expire.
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
