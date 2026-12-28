"use client";

import dynamic from "next/dynamic";
import { useRef, useSyncExternalStore } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { CalendarCheck, Check, Film, Flame, Gamepad2, Play } from "lucide-react";
import CtaButton from "@/components/CtaButton";
import Phone from "@/components/Phone";
import AnalyticsCard from "@/components/AnalyticsCard";
import FlyingClip from "@/components/FlyingClip";
import Confetti, { type ConfettiHandle } from "@/components/Confetti";
import { SIGNUP_HREF } from "@/lib/site";

const IslandScene = dynamic(() => import("@/components/IslandScene"), { ssr: false });

gsap.registerPlugin(ScrollTrigger, useGSAP);

const STEPS = [
  { title: "Connect your game", desc: "Open Studio once. We scan your game and find the moments players love." },
  { title: "We film a week of shorts", desc: "Real gameplay, cut, captioned and set to music. Seven videos in one click." },
  { title: "Then forget about it", desc: "Autopilot posts one every day to TikTok, YouTube Shorts and Reels." },
  { title: "It learns what works", desc: "When a video does well, we work out why, and the next batch does more of it." },
];

const ROW = [
  {
    key: "left",
    size: "w-[230px]",
    scene: "obby",
    platform: "tiktok",
    caption: "HE ALWAYS FALLS ON THIS JUMP",
    clip: "Clip 2/7",
    label: "Demo short: obby run",
  },
  {
    key: "center",
    size: "w-[250px]",
    scene: "simulator",
    platform: "shorts",
    caption: "ONE ROCK BLOCKS THE WHOLE MAP",
    clip: "Clip 1/7",
    label: "Demo short: breaking the rock",
  },
  {
    key: "right",
    size: "w-[230px]",
    scene: "tycoon",
    platform: "reels",
    caption: "IT STARTED WITH ONE DROPPER",
    clip: "Clip 3/7",
    label: "Demo short: tycoon cinematic",
  },
] as const;

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const THUMBS = [
  "linear-gradient(160deg,#6d5cff,#ff7ad9)",
  "linear-gradient(160deg,#38BDF8,#6d5cff)",
  "linear-gradient(160deg,#FACC15,#F472B6)",
  "linear-gradient(160deg,#F472B6,#7C5CFF)",
  "linear-gradient(160deg,#38BDF8,#0EA5A4)",
  "linear-gradient(160deg,#FB923C,#EF4444)",
  "linear-gradient(160deg,#7C5CFF,#38BDF8)",
];

const pill =
  "inline-flex items-center gap-2 rounded-full border border-line bg-surface px-[14px] py-2 text-[13px] font-semibold text-white";
const chip =
  "flex items-center gap-2 rounded-xl border border-white/[.12] bg-[rgba(14,14,18,.8)] px-3 py-2 text-[13px] font-bold text-white";

function words(text: string, grad = false) {
  return text.split(" ").map((w, i, a) => (
    <span key={i}>
      <span className="inline-block overflow-hidden align-bottom pb-[0.12em] -mb-[0.12em]">
        <span
          data-word
          className="inline-block"
          style={
            grad
              ? {
                  background: "linear-gradient(180deg,var(--color-white),var(--grad-end,#9CA3AF))",
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  color: "transparent",
                }
              : undefined
          }
        >
          {w}
        </span>
      </span>
      {i < a.length - 1 ? " " : null}
    </span>
  ));
}

const WIDE = "(min-width: 1024px)";
function subscribeWide(cb: () => void) {
  const m = window.matchMedia(WIDE);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}

export default function Hero() {
  const root = useRef<HTMLElement>(null);
  const progressRef = useRef(0);
  const confetti = useRef<ConfettiHandle>(null);
  const layout = useSyncExternalStore(
    subscribeWide,
    () => (window.matchMedia(WIDE).matches ? "desktop" : "mobile"),
    () => "desktop" as const,
  );

  useGSAP(
    () => {
      const section = root.current;
      if (!section) return;
      const mm = gsap.matchMedia();

      // mobile condition needed: matchMedia skips the handler when no condition matches
      mm.add(
        {
          wide: "(min-width: 1024px)",
          mobile: "(max-width: 767px)",
          reduce: "(prefers-reduced-motion: reduce)",
        },
        (ctx) => {
          const { wide, mobile, reduce } = ctx.conditions as { wide: boolean; mobile: boolean; reduce: boolean };

          gsap.set("[data-row]", { xPercent: -50, yPercent: -50 });
          gsap.set("[data-hero-phone]", { rotation: wide ? -6 : 0 });
          gsap.set("[data-hero-inner]", { transformPerspective: 800 });

          if (reduce) return;

          // entrance
          gsap
            .timeline({ defaults: { ease: "power3.out" } })
            .from("[data-word]", { yPercent: 110, duration: 0.7, stagger: 0.05 }, 0)
            .from("[data-fade]", { y: 16, opacity: 0, duration: 0.5, stagger: 0.06 }, 0.35)
            .from(
              "[data-hero-enter]",
              { y: 120, opacity: 0, duration: 0.9, ease: "back.out(1.3)", stagger: 0.1 },
              0.1,
            );

          // idle floats on inner wrappers
          gsap.utils.toArray<HTMLElement>("[data-hero-inner], [data-chip-float]").forEach((el, i) => {
            gsap.to(el, { y: -10, duration: 2.4 + i * 0.5, ease: "sine.inOut", yoyo: true, repeat: -1, delay: 1.3 });
          });

          gsap.to("[data-rec-dot]", { opacity: 0.25, duration: 0.5, yoyo: true, repeat: -1, ease: "sine.inOut" });

          // mouse tilt
          const tiltRow = [gsap.quickTo("[data-row-tilt]", "rotationY", { duration: 0.8, ease: "power3" }), gsap.quickTo("[data-row-tilt]", "rotationX", { duration: 0.8, ease: "power3" })];
          const tiltHero = [gsap.quickTo("[data-hero-inner]", "rotationY", { duration: 0.8, ease: "power3" }), gsap.quickTo("[data-hero-inner]", "rotationX", { duration: 0.8, ease: "power3" })];
          const onMove = (e: PointerEvent) => {
            if (document.documentElement.classList.contains("sb-drag")) return;
            const nx = (e.clientX / window.innerWidth) * 2 - 1;
            const ny = (e.clientY / window.innerHeight) * 2 - 1;
            tiltRow[0](nx * 8);
            tiltRow[1](-ny * 5);
            tiltHero[0](nx * 6);
            tiltHero[1](-ny * 4);
          };
          if (!mobile) window.addEventListener("pointermove", onMove, { passive: true });

          // phones scale with screen height so short ones (iPhone SE) still fit
          const base = () => (mobile ? 0.6 * Math.min(1, window.innerHeight / 812) : wide ? Math.min(1, window.innerHeight / 1000) : window.innerHeight < 640 ? 0.72 : 0.85);
          const off = () => (wide ? 300 : Math.min(300, window.innerWidth * 0.3));
          const sideOp = wide ? 0.15 : 0;

          let armed = true;
          const celebrate = () => {
            const phone = section.querySelector("[data-row-phone='center']");
            if (phone) confetti.current?.burst(phone);
          };

          const tl = gsap.timeline({
            defaults: { ease: "power2.inOut" },
            // timeline progress, not scroll progress, so the burst matches the scrubbed badge
            onUpdate: () => {
              const p = tl.progress();
              if (p < 0.68) armed = true;
              else if (p >= 0.74 && armed) {
                armed = false;
                celebrate();
              }
            },
            scrollTrigger: {
              trigger: section,
              start: "top top",
              end: mobile ? "+=4800" : "+=7200",
              pin: true,
              scrub: 1,
              anticipatePin: 1,
              invalidateOnRefresh: true,
              onUpdate: (self) => {
                progressRef.current = self.progress;
              },
            },
          });

          const swap = (from: number, to: number, at: number) => {
            tl.to(`[data-step='${from}']`, { y: -20, opacity: 0, duration: 0.3 }, at)
              .fromTo(`[data-step='${to}']`, { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4 }, at + 0.1)
              .to(`[data-seg-fill='${to}']`, { scaleX: 1, duration: 0.6, ease: "none" }, at);
          };

          // 0 -> 1.4: hero exits
          tl.to("[data-hero-text]", wide ? { x: -100, opacity: 0, duration: 1.2 } : { y: -80, opacity: 0, duration: 1.2 }, 0)
            .to(
              "[data-hero-phone]",
              wide ? { x: 220, y: 200, rotation: 12, opacity: 0, duration: 1.2 } : { y: 160, opacity: 0, duration: 1.2 },
              0,
            )
            .to("[data-hero-chip]", { x: (i: number) => (i ? 60 : -60), opacity: 0, duration: 1, stagger: 0.1 }, 0)
            .fromTo("[data-steps-head]", { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4 }, 1.0);

          // stacked layouts: island starts below the hero text, rises to the middle for the steps
          if (!wide) tl.to("[data-world]", { yPercent: mobile ? -70 : -34, duration: 1.2 }, 0);

          // step 0: connect
          tl.to("[data-seg-fill='0']", { scaleX: 1, duration: 0.6, ease: "none" }, 1.4)
            .fromTo("[data-step='0']", { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4 }, 1.4)
            .fromTo("[data-chip-connect]", { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5 }, 1.4)
            .to("[data-scan-a]", { opacity: 0, duration: 0.3 }, 2.6)
            .to("[data-scan-b]", { opacity: 1, duration: 0.3 }, 2.7);

          // step 1: film
          swap(0, 1, 3.6);
          tl.to("[data-chip-connect]", { y: 16, opacity: 0, duration: 0.3 }, 3.6)
            .fromTo(
              "[data-row-phone]",
              { x: 0, y: -40, scale: 0.12, opacity: 0, rotation: (i: number) => (i - 1) * 20 },
              {
                x: (i: number) => (i - 1) * off(),
                y: 0,
                scale: base,
                opacity: 1,
                rotation: 0,
                duration: 1.4,
                stagger: 0.18,
                ease: "power3.out",
              },
              3.6,
            )
            .fromTo("[data-rec]", { opacity: 0, scale: 0.8 }, { opacity: 1, scale: 1, duration: 0.4, stagger: 0.1 }, 4.6)
            .fromTo("[data-chip-ready]", { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4 }, 4.8)
            .to("[data-world]", { opacity: 0.45, duration: 0.8 }, 5.2);

          // step 2: forget about it
          swap(1, 2, 6.0);
          tl.to("[data-rec]", { opacity: 0, duration: 0.3 }, 6.0)
            .to("[data-chip-ready]", { opacity: 0, y: 10, duration: 0.3 }, 6.0)
            .to("[data-row-phone]", { y: -60, scale: () => base() * 0.82, duration: 0.8 }, 6.0)
            .fromTo("[data-autopilot]", { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5 }, 6.2)
            .to("[data-toggle-knob]", { x: 18, backgroundColor: "var(--color-black)", duration: 0.35 }, 6.6)
            .to("[data-toggle-track]", { backgroundColor: "var(--color-white)", duration: 0.35 }, 6.6)
            .fromTo("[data-day-thumb]", { y: -26, opacity: 0 }, { y: 0, opacity: 1, duration: 0.3, stagger: 0.18, ease: "back.out(1.6)" }, 6.8)
            .fromTo("[data-day-check]", { scale: 0, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.3, stagger: 0.18 }, 6.9)
            .fromTo("[data-day-dots]", { opacity: 0 }, { opacity: 1, duration: 0.3, stagger: 0.18 }, 6.9)
            .to("[data-world]", { opacity: 0.25, duration: 1.4 }, 6.2);

          // step 3: it keeps getting better
          swap(2, 3, 8.4);
          tl.to("[data-autopilot]", { opacity: 0, y: 30, duration: 0.5 }, 8.4)
            .to(
              "[data-row-phone='left']",
              { opacity: sideOp, scale: () => base() * 0.7, x: -380, duration: 0.8 },
              8.4,
            )
            .to(
              "[data-row-phone='right']",
              { opacity: sideOp, scale: () => base() * 0.7, x: 380, duration: 0.8 },
              8.4,
            )
            .to("[data-row-phone='center']", { x: 0, y: () => (mobile ? -60 + Math.max(0, 812 - window.innerHeight) * 0.24 : 40), scale: () => base() * (mobile ? 0.7 : 0.98), duration: 0.8 }, 8.4)
            .fromTo("[data-viral-glow]", { opacity: 0 }, { opacity: 1, duration: 0.7 }, 8.6)
            .fromTo(
              "[data-viral-badge]",
              { opacity: 0, scale: 0.6 },
              { opacity: 1, scale: 1, duration: 0.4, ease: "back.out(2)" },
              8.8,
            )
            .fromTo("[data-analytics]", mobile ? { y: 40, opacity: 0 } : { x: 60, opacity: 0 }, { x: 0, y: 0, opacity: 1, duration: 0.7 }, 9.0)
            .set({}, {}, 12);

          gsap.to("[data-viral-pulse]", { scale: 1.04, duration: 0.7, yoyo: true, repeat: -1, ease: "sine.inOut" });

          document.fonts.ready.then(() => ScrollTrigger.refresh());

          return () => {
            window.removeEventListener("pointermove", onMove);
            progressRef.current = 0;
          };
        },
      );

      return () => mm.revert();
    },
    { scope: root },
  );

  return (
    <section ref={root} id="how" className="relative h-[100svh] min-h-[600px] overflow-hidden">
      <div
        aria-hidden
        data-hero-tint
        className="pointer-events-none absolute inset-0 z-0"
        style={{ background: "radial-gradient(60% 50% at 20% 10%, rgba(255,255,255,.06), transparent)" }}
      />

      {/* text column */}
      <div data-hero-body className="w-full px-6 md:px-10 xl:px-[clamp(40px,5vw,96px)] pb-8 pt-[110px] max-md:[@media(max-height:740px)]:pt-[84px] md:pt-[88px] lg:flex lg:h-full lg:items-center lg:pb-0 lg:pt-[68px]">
        <div
          data-hero-text
          // scrolled past, this block is invisible: a keyboard user who tabs back to it goes back up to it
          onFocus={(e) => e.target.matches(":focus-visible") && window.scrollY > 200 && window.scrollTo(0, 0)}
          className="relative z-10 flex flex-col items-center text-center lg:w-1/2 lg:items-start lg:text-left"
        >
          <div
            data-fade
            data-eyebrow
            className="inline-flex items-center gap-2 rounded-full border border-line bg-white/[.06] px-3 py-1.5 text-[13px] font-semibold text-white/80"
          >
            <span className="size-1.5 rounded-full bg-white" />
            For Roblox developers
          </div>
          <h1
            className="mt-5 font-display font-black leading-[.95] tracking-[-0.035em] text-white"
            style={{ fontSize: "clamp(42px, 3.4vw, 68px)" }}
          >
            <span className="block">{words("Connect your game.")}</span>
            <span className="block">{words("Shorts on autopilot.", true)}</span>
          </h1>
          <p data-fade className="mt-5 max-w-[520px] text-[18px] lg:max-w-[min(520px,36vw)] leading-[1.55] text-muted">
            We film your Roblox game, edit it into shorts and post one every day to TikTok, YouTube Shorts and Reels.
            You just keep building.
          </p>
          <div data-fade className="mt-8 flex flex-wrap justify-center gap-3 lg:justify-start">
            <CtaButton href={SIGNUP_HREF} size="lg">
              Get your free video
            </CtaButton>
            <CtaButton href="#examples" size="lg" variant="ghost" className="max-md:[@media(max-height:740px)]:!hidden">
              <span className="inline-flex items-center gap-2">
                <Play size={16} aria-hidden /> See examples
              </span>
            </CtaButton>
          </div>
          <p data-fade className="mt-3 text-[13px] text-muted">
            3 free videos, no card · Posting needs a plan
          </p>
        </div>
      </div>

      {/* 3D world: below the hero text until lg, full-bleed behind it from lg */}
      <div data-world className="absolute inset-x-0 -bottom-[6%] top-[66%] z-0 max-md:[@media(max-height:740px)]:top-[72%] [mask-image:linear-gradient(to_bottom,transparent,#000_20%)] md:-bottom-[15%] md:top-[45%] lg:inset-0 lg:[mask-image:none]">
        <div className="absolute inset-0">
          <IslandScene progress={progressRef} layout={layout} />
        </div>
        <div
          aria-hidden
          data-world-fade
          className="pointer-events-none absolute inset-0"
          style={{ background: "radial-gradient(70% 60% at 50% 50%, transparent, var(--bg))" }}
        />
      </div>

      {/* hero phone (lg+, narrower screens have no free room next to the text) */}
      <div
        data-hero-phone
        className="absolute bottom-[-8%] right-[clamp(70px,6.5vw,150px)] z-10 hidden w-[clamp(240px,16.5vw,340px)] lg:block"
      >
        <div aria-hidden className="pointer-events-none absolute inset-0 z-0 hidden lg:block">
          <div data-hero-enter className="absolute left-0 top-0 w-full">
            <div style={{ transform: "translate(-52%, 7%) rotate(-9deg) scale(.84)" }}>
              <div style={{ filter: "brightness(.55)" }}>
                <Phone scene="obby" platform="tiktok" caption="HE ALWAYS FALLS ON THIS JUMP" handle="@yourgame" className="w-full" label="Demo short: obby" />
              </div>
            </div>
          </div>
          <div data-hero-enter className="absolute left-0 top-0 w-full">
            <div style={{ transform: "translate(44%, 10%) rotate(8deg) scale(.84)" }}>
              <div style={{ filter: "brightness(.55)" }}>
                <Phone scene="tycoon" platform="reels" cinematicIntro caption="IT STARTED WITH ONE DROPPER" handle="@yourgame" className="w-full" label="Demo short: tycoon" />
              </div>
            </div>
          </div>
        </div>
        <div data-hero-enter className="relative z-10">
          <div data-hero-inner>
            <Phone
              scene="simulator"
              platform="shorts"
              caption="ONE ROCK BLOCKS THE WHOLE MAP"
              handle="@yourgame"
              className="w-full"
              label="Demo short: breaking the rock"
            />
          </div>
        </div>
        <div data-hero-chip className="absolute z-20 hidden lg:block" style={{ left: -40, top: 40 }}>
          <div data-hero-enter>
            <div data-chip-float className={chip}>
              <Film size={14} aria-hidden /> Cut and captioned
            </div>
          </div>
        </div>
        <div data-hero-chip className="absolute z-20 hidden lg:block" style={{ left: -190, top: 300 }}>
          <div data-hero-enter>
            <div data-chip-float className={`${chip} whitespace-nowrap`}>
              <CalendarCheck size={14} aria-hidden /> Scheduled · 6:00 PM
            </div>
          </div>
        </div>
      </div>

      {/* pinned step head */}
      <h2 className="sr-only pinned-only">How it works</h2>
      <div className="pinned-only pointer-events-none absolute inset-x-0 top-[80px] z-20 flex justify-center md:top-[96px]">
        <div data-steps-head className="w-[640px] max-w-full px-6 text-center opacity-0">
          <div className="flex justify-center gap-1.5" aria-hidden>
            {STEPS.map((_, i) => (
              <div key={i} className="h-[3px] w-14 overflow-hidden rounded-full bg-white/15">
                <div data-seg-fill={i} className="h-full origin-left bg-white" style={{ transform: "scaleX(0)" }} />
              </div>
            ))}
          </div>
          <div className="relative mt-5 h-[140px]">
            {STEPS.map((s, i) => (
              <div key={s.title} data-step={i} className="absolute inset-x-0 top-0 opacity-0">
                <div className="text-[13px] font-bold tracking-[0.2em] text-muted">0{i + 1}</div>
                <h3 className="mt-1 font-display text-[28px] font-black leading-tight text-white md:text-[40px]">{s.title}</h3>
                <p className="mt-1 text-[14px] text-muted md:text-[16px]">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* pinned phone row */}
      <div
        data-row
        className="pinned-only pointer-events-none absolute left-1/2 top-[56%] z-[15]"
        style={{ perspective: 1200 }}
      >
        <div data-row-tilt className="grid place-items-center">
          {ROW.map((p) => (
            <div key={p.key} data-row-phone={p.key} className="relative col-start-1 row-start-1 opacity-0">
              {p.key === "center" && (
                <>
                  <div aria-hidden className="absolute inset-0 -z-10 grid place-items-center">
                    <div
                      data-viral-glow
                      className="size-[420px] shrink-0 rounded-full opacity-0"
                      style={{ background: "radial-gradient(circle, rgba(255,255,255,.18), transparent 65%)" }}
                    />
                  </div>
                  <div className="absolute inset-x-0 top-0 z-10 flex -translate-y-[120%] justify-center">
                    <div data-viral-badge className="opacity-0">
                      <div
                        data-viral-pulse
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-3 py-1.5 text-[13px] font-extrabold text-black"
                      >
                        <Flame size={14} color="currentColor" aria-hidden /> Example: your top video
                      </div>
                    </div>
                  </div>
                </>
              )}
              <Phone
                scene={p.scene}
                cinematicIntro={p.scene === "tycoon"}
                platform={p.platform}
                caption={p.caption}
                handle="@yourgame"
                className={p.size}
                label={p.label}
              >
                <div
                  data-rec
                  aria-hidden
                  className="absolute left-3 top-16 flex items-center gap-1.5 rounded-full bg-black/60 px-2 py-1 text-[11px] font-extrabold text-white opacity-0"
                >
                  <span data-rec-dot className="size-2 rounded-full bg-[#EF4444]" />
                  REC <span className="font-semibold text-white/70">{p.clip}</span>
                </div>
              </Phone>
            </div>
          ))}
        </div>
      </div>

      {/* bottom chip slot */}
      <div className="pinned-only pointer-events-none absolute inset-x-0 bottom-[28px] z-20 flex justify-center">
        <div className="relative h-[38px] w-[260px]">
          <div className="absolute inset-0 flex justify-center">
            <div data-chip-connect className={`${pill} opacity-0`}>
              <span className="flex size-6 items-center justify-center rounded-lg bg-white/10">
                <Gamepad2 size={14} aria-hidden />
              </span>
              <span className="inline-grid">
                <span data-scan-a className="col-start-1 row-start-1">
                  Scanning your game…
                </span>
                <span data-scan-b className="col-start-1 row-start-1 inline-flex items-center gap-1 opacity-0">
                  Connected <Check size={12} aria-hidden />
                </span>
              </span>
            </div>
          </div>
          <div className="absolute inset-0 flex justify-center">
            <div data-chip-ready className={`${pill} opacity-0`}>
              <Film size={14} aria-hidden /> 7 videos ready
            </div>
          </div>
        </div>
      </div>

      {/* autopilot card */}
      <div className="pinned-only pointer-events-none absolute inset-x-0 bottom-[28px] z-20 flex justify-center px-4">
        <div
          data-autopilot
          className="flex w-[520px] max-w-full flex-col gap-3 rounded-[18px] border border-line bg-surface p-4 opacity-0"
        >
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[15px] font-extrabold text-white">Autopilot</div>
              <div className="text-xs text-muted">One video a day, every day</div>
            </div>
            <div data-toggle-track className="relative h-[26px] w-11 rounded-full bg-white/15">
              <div data-toggle-knob className="absolute left-[3px] top-[3px] size-5 rounded-full bg-white" />
            </div>
          </div>
          <div className="flex justify-between gap-1.5">
            {DAYS.map((d, i) => (
              <div
                key={d}
                className="relative flex h-[66px] w-[60px] min-w-0 shrink flex-col items-center rounded-[10px] border border-line bg-white/5 pt-1.5"
              >
                <span className="text-[11px] leading-none text-muted">{d}</span>
                <span
                  data-day-thumb
                  aria-hidden
                  className="mt-1 h-[30px] w-[18px] rounded-[3px] opacity-0"
                  style={{ background: THUMBS[i] }}
                />
                <span
                  data-day-check
                  className="absolute left-[calc(50%+2px)] top-[33px] flex size-5 items-center justify-center rounded-full bg-white text-black opacity-0"
                >
                  <Check size={14} aria-hidden />
                </span>
                <span data-day-dots className="absolute bottom-1.5 flex gap-[3px] opacity-0" aria-hidden>
                  <i className="size-1 rounded-full bg-white/60" />
                  <i className="size-1 rounded-full bg-white/60" />
                  <i className="size-1 rounded-full bg-white/60" />
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* analytics card, right of the viral phone */}
      <div className="pinned-only pointer-events-none absolute bottom-[20px] left-1/2 z-20 origin-bottom -translate-x-1/2 scale-[.85] max-md:[@media(max-height:740px)]:scale-[.68] md:bottom-auto md:left-[min(calc(50%_+_190px),calc(100%_-_262px))] md:top-[56%] md:origin-left md:translate-x-0 md:-translate-y-1/2 lg:left-[min(calc(50%_+_190px),calc(100%_-_316px))] lg:scale-100">
        <div data-analytics className="relative opacity-0">
          <div
            aria-hidden
            className="absolute right-full top-1/2 hidden w-[60px] border-t border-dashed border-white/30 md:block"
          />
          <AnalyticsCard />
        </div>
      </div>

      <FlyingClip />
      <Confetti ref={confetti} />
    </section>
  );
}
