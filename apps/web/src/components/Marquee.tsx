"use client";

import { useRef } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const ROW1 = ["TikTok", "YouTube Shorts", "Reels"];
const ROW2 = ["Every day", "On autopilot", "While you build"];

function Group({ words, outline, hidden }: { words: string[]; outline?: boolean; hidden?: boolean }) {
  const items = Array.from({ length: 4 }, () => words).flat();
  return (
    <div className="flex shrink-0 items-center" aria-hidden={hidden || undefined}>
      {items.map((w, i) => (
        <span key={i} className="flex items-center">
          <span>{w}</span>
          <span
            aria-hidden
            className={`mx-[0.45em] inline-block size-[14px] shrink-0 rounded-[3px] ${outline ? "bg-white/35" : "bg-white"}`}
          />
        </span>
      ))}
    </div>
  );
}

function Row({ words, outline }: { words: string[]; outline?: boolean }) {
  return (
    <div
      data-row
      className="flex w-max items-center whitespace-nowrap font-display font-black uppercase leading-[1.05] tracking-[-0.02em]"
      style={{
        fontSize: "clamp(48px, 8vw, 120px)",
        ...(outline
          ? // fill with the page bg painted over a double-width stroke: hides the font's overlapping inner contours, leaves a clean outer outline
            { color: "var(--bg)", WebkitTextStroke: "3px color-mix(in srgb, var(--color-white) 40%, transparent)", paintOrder: "stroke fill" }
          : { color: "var(--color-white)" }),
      }}
    >
      <Group words={words} outline={outline} />
      <Group words={words} outline={outline} hidden />
    </div>
  );
}

export default function Marquee() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add(
        { motion: "(prefers-reduced-motion: no-preference)", reduce: "(prefers-reduced-motion: reduce)" },
        (ctx) => {
          if ((ctx.conditions as { reduce: boolean }).reduce) return;
          const rows = gsap.utils.toArray<HTMLElement>("[data-row]");
          const tweens = [
            gsap.fromTo(rows[0], { xPercent: 0 }, { xPercent: -50, duration: 40, ease: "none", repeat: -1 }),
            gsap.fromTo(rows[1], { xPercent: -50 }, { xPercent: 0, duration: 40, ease: "none", repeat: -1 }),
          ];
          // offset so a negative timeScale never runs into time 0
          tweens.forEach((t) => t.totalTime(t.rawTime() + t.duration() * 100));

          const reset = gsap.delayedCall(0.12, () => {
            gsap.to(tweens, { timeScale: 1, duration: 0.6, overwrite: "auto" });
            gsap.to(rows, { skewX: 0, duration: 0.6, overwrite: "auto" });
          });
          reset.pause();

          ScrollTrigger.create({
            trigger: root.current,
            start: "top bottom",
            end: "bottom top",
            onUpdate: (self) => {
              const v = self.getVelocity() / 1000;
              gsap.to(tweens, { timeScale: self.direction * (1 + Math.abs(v) * 0.6), duration: 0.6, overwrite: "auto" });
              gsap.to(rows, { skewX: gsap.utils.clamp(-12, 12, v * -2), duration: 0.6, overwrite: "auto" });
              reset.restart(true);
            },
          });
        },
      );
      return () => mm.revert();
    },
    { scope: root },
  );

  return (
    <section ref={root} id="marquee" aria-hidden className="fade-x overflow-hidden border-y border-line py-16">
      <Row words={ROW1} />
      <Row words={ROW2} outline />
    </section>
  );
}
