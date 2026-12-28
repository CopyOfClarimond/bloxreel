"use client";

import { useRef } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { siInstagram, siTiktok, siYoutubeshorts } from "simple-icons";
import { SIGNUP_HREF } from "@/lib/site";
import CtaButton from "./CtaButton";
import ScrollWords from "./ScrollWords";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const GRADS = [
  ["#7C5CFF", "#FF7AD9"],
  ["#6EC6FF", "#CDEFFF"],
  ["#FFB86B", "#FFE3A3"],
  ["#34D399", "#A7F3D0"],
];
const ICONS = [siTiktok, siYoutubeshorts, siInstagram];

// pos: css edge placement; y0/y1: scrub travel; r0/r1: rotation; x1: drift toward center
const VIDEOS = [
  { pos: { left: "3%", top: "10%" }, w: 110, y0: 300, y1: -120, r0: -14, r1: -6, x1: 50 },
  { pos: { left: "14%", top: "56%" }, w: 130, y0: 480, y1: -220, r0: -8, r1: 4, x1: -40 },
  { pos: { left: "5%", top: "34%" }, w: 90, y0: 220, y1: -100, r0: 10, r1: 0, x1: 70 },
  { pos: { left: "24%", top: "4%" }, w: 100, y0: 380, y1: -160, r0: 6, r1: -4, x1: 30 },
  { pos: { right: "3%", top: "14%" }, w: 120, y0: 340, y1: -140, r0: 12, r1: 5, x1: -50 },
  { pos: { right: "13%", top: "58%" }, w: 140, y0: 500, y1: -300, r0: 8, r1: -3, x1: 40 },
  { pos: { right: "5%", top: "38%" }, w: 90, y0: 240, y1: -110, r0: -10, r1: 2, x1: -70 },
  { pos: { right: "24%", top: "3%" }, w: 100, y0: 420, y1: -180, r0: -6, r1: 4, x1: -30 },
];

export default function FinalCta() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add({ motion: "(prefers-reduced-motion: no-preference)", reduce: "(prefers-reduced-motion: reduce)" }, (ctx) => {
        if (!ctx.conditions?.motion) return;
        const el = root.current;
        if (!el) return;
        const tl = gsap.timeline({ scrollTrigger: { trigger: el, start: "top 70%", end: "bottom bottom", scrub: 1 } });
        el.querySelectorAll<HTMLElement>("[data-vid]").forEach((v, i) => {
          const c = VIDEOS[i];
          tl.fromTo(v, { y: c.y0, x: 0, rotate: c.r0 }, { y: c.y1, x: c.x1, rotate: c.r1, ease: "none", duration: 1 }, 0);
          tl.fromTo(v, { opacity: 0 }, { opacity: 0.9, ease: "none", duration: 0.3 }, 0);
          tl.to(v, { opacity: 0.35, ease: "none", duration: 0.3 }, 0.6);
        });
        tl.fromTo("[data-fc-head]", { scale: 0.9 }, { scale: 1, ease: "none", duration: 0.6 }, 0);
        tl.fromTo("[data-fc-cta]", { y: 30, opacity: 0 }, { y: 0, opacity: 1, ease: "none", duration: 0.3 }, 0.7);
      });
    },
    { scope: root },
  );

  return (
    <section ref={root} id="final" className="relative h-[160vh] motion-reduce:h-auto">
      <div
        data-final-inner
        className="sticky top-0 flex h-svh flex-col items-center justify-center overflow-clip px-6 text-center motion-reduce:static motion-reduce:h-auto motion-reduce:py-[140px]"
        style={{ background: "radial-gradient(50% 60% at 50% 100%, rgba(255,255,255,.08), transparent)" }}
      >
        <div aria-hidden className="pointer-events-none absolute inset-0 motion-reduce:hidden">
          {VIDEOS.map((c, i) => {
            const [g1, g2] = GRADS[i % GRADS.length];
            const icon = ICONS[i % ICONS.length];
            return (
              <div
                key={i}
                data-vid
                className="absolute overflow-hidden rounded-[16px]"
                style={{ ...c.pos, width: c.w, aspectRatio: "9 / 16", background: `linear-gradient(160deg, ${g1}, ${g2})` }}
              >
                <span className="absolute left-2 top-2 flex h-[18px] w-[26px] items-center justify-center rounded-full bg-[#fff]">
                  <svg viewBox="0 0 24 24" width={11} height={11} fill="#0A0A0A">
                    <path d={icon.path} />
                  </svg>
                </span>
                <span className="absolute inset-x-2 bottom-3 h-2 rounded-full bg-[#fff]/85" />
                <span className="absolute bottom-[6px] left-2 h-1 w-1/2 rounded-full bg-[#fff]/60" />
              </div>
            );
          })}
        </div>

        <div data-fc-head className="relative z-10">
          <ScrollWords
            as="h2"
            text={"Connect your game.\nForget about marketing."}
            lineClassNames={["", "bg-clip-text text-transparent bg-[linear-gradient(180deg,var(--color-white),var(--grad-end,#9CA3AF))]"]}
            className="font-display text-[clamp(38px,5vw,72px)] font-black leading-[.95] tracking-[-0.035em] text-white"
          />
        </div>
        <div data-fc-cta className="relative focus-within:!opacity-100 z-10 mt-10 flex justify-center">
          <CtaButton href={SIGNUP_HREF} size="lg">
            Get your free video
          </CtaButton>
        </div>
        <p data-fc-cta className="relative z-10 mt-3 text-[13px] text-muted">
          3 free videos, no card · Posting needs a plan
        </p>
      </div>
    </section>
  );
}
