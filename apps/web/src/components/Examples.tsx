"use client";

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { useRef } from "react";
import Phone from "./Phone";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const ITEMS = [
  {
    scene: "obby",
    platform: "tiktok",
    caption: "THIS OBBY IS IMPOSSIBLE",
    views: 12400,
    title: "Gameplay highlight",
    sub: "Fast cuts of your core loop with a hook in the first 2 seconds.",
    chips: ["Hook in 2s", "Fast cuts", "Auto captions"],
  },
  {
    scene: "simulator",
    platform: "shorts",
    caption: "POV: YOU REBIRTH 100 TIMES",
    views: 48200,
    title: "Satisfying progression",
    sub: "Upgrades, rebirths and big rewards. The number-go-up moments.",
    chips: ["Number go up", "Zoom punches", "Sound effects"],
  },
  {
    scene: "tycoon",
    platform: "reels",
    caption: "MY TYCOON MAKES $1M/SEC",
    views: 30900,
    title: "AI cinematic hook",
    sub: "A cinematic intro, then real gameplay.",
    chips: ["Cinematic intro", "Real gameplay", "Pro plan"],
    cinematic: true,
  },
] as const;

export default function Examples() {
  const root = useRef<HTMLElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const section = root.current;
      const track = trackRef.current;
      const bar = barRef.current;
      const head = headRef.current;
      if (!section || !track || !bar || !head) return;
      const slides = gsap.utils.toArray<HTMLElement>("[data-slide]", section);
      const mm = gsap.matchMedia();

      mm.add(
        {
          wide: "(min-width: 768px)",
          mobile: "(max-width: 767px)",
          reduce: "(prefers-reduced-motion: reduce)",
        },
        (ctx) => {
          const { wide, reduce } = ctx.conditions as { wide: boolean; reduce: boolean };
          if (reduce) return;

          if (!wide) {
            slides.forEach((s) =>
              gsap.from(s, {
                y: 40,
                opacity: 0,
                duration: 0.6,
                ease: "power3.out",
                scrollTrigger: { trigger: s, start: "top 85%", once: true },
              }),
            );
            return;
          }

          const phones = slides.map((s) => s.querySelector<HTMLElement>("[data-ph]")!);
          gsap.set(slides, { transformPerspective: 1400 });
          const setters = slides.map((s, i) => ({
            ry: gsap.quickSetter(s, "rotateY", "deg"),
            sc: gsap.quickSetter(s, "scale"),
            op: gsap.quickSetter(s, "opacity"),
            rz: gsap.quickSetter(phones[i], "rotateZ", "deg"),
          }));
          const setBar = gsap.quickSetter(bar, "scaleX");
          const clamp = gsap.utils.clamp(-1, 1);

          const update = (progress: number) => {
            const vw = window.innerWidth;
            const left = track.getBoundingClientRect().left;
            slides.forEach((s, i) => {
              const offset = left + s.offsetLeft + s.offsetWidth / 2 - vw / 2;
              const d = clamp(offset / (vw / 2));
              const a = Math.abs(d);
              setters[i].ry(d * -28);
              setters[i].sc(1 - a * 0.12);
              setters[i].op(1 - a * 0.45);
              setters[i].rz(d * 4);
            });
            setBar(progress);
          };

          const dist = () => track.scrollWidth - window.innerWidth * 0.6;
          // y drift keeps the pinned screen moving vertically; phones drift more than the text for depth
          const tl = gsap.timeline({
            defaults: { ease: "none" },
            onUpdate: () => update(tl.progress()),
            scrollTrigger: {
              trigger: section,
              start: "top top",
              end: () => "+=" + (track.scrollWidth - window.innerWidth * 0.55),
              pin: true,
              scrub: 1,
              // no anticipatePin: with Lenis it makes the screen jump as the pin starts
              invalidateOnRefresh: true,
            },
          });
          tl.fromTo(track, { x: 0, y: 60 }, { x: () => -dist(), y: -60 }, 0).fromTo(head.children, { y: 30 }, { y: -30 }, 0);
          update(0);

          return () => {
            gsap.set([...slides, ...phones, bar, track, ...head.children], { clearProps: "all" });
          };
        },
      );

      return () => mm.revert();
    },
    { scope: root },
  );

  return (
    <section
      ref={root}
      id="examples"
      className="relative px-6 py-24 md:flex md:h-[100svh] md:items-center md:overflow-hidden md:px-0 md:py-0"
    >
      <div ref={headRef} className="relative z-10 mb-12 md:mb-0 md:flex md:flex-col md:justify-center md:self-stretch md:w-[38vw] md:shrink-0 md:bg-[var(--bg)] md:py-10 md:pl-[clamp(40px,5vw,96px)] md:pr-8">
        <p className="text-[12px] font-bold uppercase tracking-[0.2em] text-muted">Examples</p>
        <h2 className="mt-4 font-display font-black leading-[1.02] text-white" style={{ fontSize: "clamp(36px,4.4vw,64px)" }}>
          Shorts that look like you hired an editor.
        </h2>
        <p className="mt-5 max-w-[480px] text-[17px] text-muted">
          Three video types ship at launch. Every one is cut, captioned and set to music for you.
        </p>
        <div className="mt-8 hidden h-[3px] w-[200px] overflow-hidden rounded-full bg-white/15 md:block" aria-hidden>
          <div ref={barRef} className="h-full origin-left bg-white" style={{ transform: "scaleX(0)" }} />
        </div>
      </div>

      <div
        ref={trackRef}
        className="relative flex flex-col gap-16 md:w-max md:flex-row md:gap-[80px] md:pr-[10vw]"
      >
        {ITEMS.map((it) => {
          return (
            <div
              key={it.title}
              data-slide
              className="flex flex-col items-center gap-8 md:w-[592px] md:shrink-0 md:flex-row md:gap-8"
            >
              <div data-ph className="shrink-0">
                <Phone
                  scene={it.scene}
                  platform={it.platform}
                  cinematicIntro={"cinematic" in it}
                  caption={it.caption}
                  handle="@yourgame"
                  viewsStart={it.views}
                  className="w-[240px] md:w-[280px]"
                  label={`Example short: ${it.title}`}
                />
              </div>
              <div className="w-full max-w-[320px] md:w-[280px]">
                <div className="flex items-center gap-2">
                  <h3 className="font-display text-[28px] font-black leading-tight text-white">{it.title}</h3>
                  {"cinematic" in it && (
                    <span className="rounded-md bg-white px-1.5 py-0.5 text-[11px] font-extrabold text-black">PRO</span>
                  )}
                </div>
                <p className="mt-2 text-[15px] text-muted">{it.sub}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {it.chips.map((c) => (
                    <span key={c} className="rounded-full border border-line px-3 py-1 text-[12px] font-semibold text-white">
                      {c}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
