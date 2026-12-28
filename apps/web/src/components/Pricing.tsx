"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { BellRing, Check, ChevronDown, Gift, MousePointerClick, ShieldCheck } from "lucide-react";
import { FREE, PLAN_IDS, PLANS, PACKS as PACK_DATA, pricePerVideo, type PlanId } from "@bloxreel/shared";
import { arrowKeys } from "@/lib/arrowKeys";
import { PLAN_NEW, PLAN_PITCH } from "@/lib/data/plan";
import { SIGNUP_HREF } from "@/lib/site";
import CtaButton from "./CtaButton";
import ScrollWords from "./ScrollWords";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const { cheap, pro, studio } = PLANS;
const FREE_ITEMS = [
  "1 free video of your own game",
  `Then ${FREE.videos - 1} better versions of it: you say what to change, we remake it`,
  "Watch and download them for 7 days",
  "With a watermark, and not posted for you",
  `${FREE.maxGames} game`,
];
const TRUST = [
  [Gift, `1 free video + ${FREE.videos - 1} better versions, no card`],
  [ShieldCheck, "Secure checkout by Paddle"],
  [BellRing, "Email 3 days before every renewal"],
  [MousePointerClick, "Cancel online anytime"],
] as const;
// Every answer here must match what the code does (reminder job, credit refund, cancel at period end).
const OBJECTIONS: [string, ReactNode][] = [
  ["Is it worth it?", "Judge it on your own game. You watch your free video, and 2 better versions of it, before you pay anything."],
  [
    "Can I get a refund?",
    <>
      Your first video and 2 better versions of it cost nothing, so you know what you are buying. If a video fails to generate, its credit comes back by itself. Payment
      refunds follow our{" "}
      <a href="/refunds" className="font-semibold text-white underline underline-offset-2">
        Refund Policy
      </a>
      .
    </>,
  ],
  ["Can I change videos as often as I like?", "Changes share your plan's monthly AI budget. We always keep enough for the videos you have left."],
  ["What if I forget to cancel?", "We email you 3 days before every renewal, so a charge never comes as a surprise."],
];
const Y = true;
const N = false;
const COMPARE: [string, ...(string | boolean)[]][] = [
  ["Videos", `1 + ${FREE.videos - 1} versions of it`, ...PLAN_IDS.map((id) => `${PLANS[id].videosPerMonth} a month`)],
  ["Changes per video (you say what, we remake it)", `${FREE.videos - 1}, on your one video`, ...PLAN_IDS.map((id) => String(PLANS[id].revisions))],
  ["Posts per day and game", N, ...PLAN_IDS.map((id) => String(PLANS[id].postsPerDay))],
  ["Games that share the videos", String(FREE.maxGames), `Up to ${cheap.maxGames}`, `Up to ${pro.maxGames}`, "Unlimited"],
  ["Posting", "Download only", "TikTok, Shorts, Reels", "TikTok, Shorts, Reels", "TikTok, Shorts, Reels"],
  ["Connected accounts", N, "3", "3", `${studio.socialSets * 3} (2 sets)`],
  ["Stats of every post", N, Y, Y, Y],
  ["Learns from your stats", N, ...PLAN_IDS.map((id) => PLANS[id].learns)],
  ["Fresh video ideas every week", N, ...PLAN_IDS.map((id) => PLANS[id].freshIdeas)],
  ["Tell it what to make", N, ...PLAN_IDS.map((id) => PLANS[id].ownIdeas)],
  ["Intro template (title with your game's name)", N, Y, Y, Y],
  ["Without watermark", N, Y, Y, Y],
  ["Captions, music, sound effects", Y, Y, Y, Y],
  ["Approve or autopilot", N, Y, Y, Y],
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

function Price({ plan, yearly }: { plan: PlanId; yearly: boolean }) {
  const { priceMonthlyUsd: m, priceYearlyUsd: y } = PLANS[plan];
  const [dollars, cents] = (yearly ? (y / 12).toFixed(2) : String(m)).split(".");
  return (
    <>
      {/* the key gives each period its own element, so the count-up on scroll never writes into the other price */}
      <p key={String(yearly)} className="price-swap mt-4 flex flex-wrap items-baseline gap-x-1.5">
        <span className="font-display text-[52px] font-black xl:text-[46px] 2xl:text-[52px] leading-none text-white">
          $<span data-price data-m={m} className="inline-block min-w-[2ch] text-left tabular-nums">{dollars}</span>
          {cents && <span className="text-[0.5em] tabular-nums">.{cents}</span>}
        </span>
        <span className="text-[16px] text-muted">/month</span>
      </p>
      <p className="mt-2 text-[14px] tabular-nums text-muted">
        {yearly ? (
          <>
            ${y} a year. <strong className="font-bold text-white">You save ${m * 12 - y}.</strong>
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
        1 free video first. Pay ${yearly ? `${y} a year` : `${m} a month`} only if you like it.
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
      <p className="relative mt-1 text-[14px] font-bold tabular-nums text-white">{plan === "studio" ? "Twice the videos of Pro" : `≈ $${pricePerVideo(plan, yearly).toFixed(2)} per finished video`}</p>
      <p className="relative mt-3 text-[14px] text-muted">{PLAN_PITCH[plan]}</p>
      <Features items={PLAN_NEW[plan]} />
      <Pay plan={plan} yearly={yearly} />
    </>
  );
  if (!best) return <div data-plan={plan === "cheap" ? "l" : "r"} className="relative flex flex-col rounded-[28px] border border-line bg-surface p-6">{body}</div>;
  return (
    <div data-plan="r" data-best className="xl:-my-4">
      <div className="relative h-full rounded-[28px] bg-white p-[2px]">
        <div className="relative flex h-full flex-col rounded-[26px] bg-[#fff3c4] p-6 xl:py-10">
          <span className="absolute right-5 top-5 rounded-full bg-white px-2.5 py-1 text-[11px] font-extrabold text-black xl:top-9">Recommended</span>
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

  const place = (animate: boolean) => {
    const b = btns.current[cur.current ? 1 : 0];
    if (!b || !pill.current) return;
    const vars = { x: b.offsetLeft, width: b.offsetWidth };
    if (animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      gsap.to(pill.current, { ...vars, duration: 0.2, ease: "power3.out" });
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
        @keyframes price-swap{from{opacity:0;transform:translateY(6px)}}
        .price-swap{animation:price-swap .16s ease-out}
        .cmp details::details-content{block-size:0;overflow:hidden;transition:block-size .25s ease,content-visibility .25s allow-discrete}
        .cmp details[open]::details-content{block-size:auto}
        .cmp details[open] .cmp-chev{transform:rotate(180deg)}
        .cmp summary::-webkit-details-marker{display:none}
        @media (prefers-reduced-motion: reduce){.price-swap{animation:none}}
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
        1 free video, then 2 better versions of it. No card needed.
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
        <div data-plan="l" className="relative flex flex-col rounded-[28px] border-2 border-line p-6">
          <h3 className="text-[18px] font-extrabold text-white">Free</h3>
          <p className="mt-4 flex items-baseline gap-1.5 font-display text-[52px] font-black leading-none text-white xl:text-[46px] 2xl:text-[52px]">$0</p>
          <p className="mt-2 text-[14px] text-muted">No card needed</p>
          <p className="mt-3 text-[14px] text-muted xl:mt-[33px]">See what your game looks like as a short.</p>
          <Features items={FREE_ITEMS} />
          <div className="relative mt-auto pt-8">
            <CtaButton href={SIGNUP_HREF} size="lg" variant="ghost" className="w-full justify-center !px-4 !py-5 !text-[17px]">
              Get your free video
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
          <div key={q} className="rounded-[20px] border border-line bg-surface p-5">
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
