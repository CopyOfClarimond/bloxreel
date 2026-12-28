"use client";

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { CalendarCheck, Link2, TrendingUp, Video } from "lucide-react";
import { useRef } from "react";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const STEPS = [
  { icon: Link2, title: "Connect your game", desc: "Open Studio once. We scan your game and find the moments players love." },
  { icon: Video, title: "We film a week of shorts", desc: "Real gameplay, cut, captioned and set to music. Seven videos in one click." },
  { icon: CalendarCheck, title: "Then forget about it", desc: "Autopilot posts one every day to TikTok, YouTube Shorts and Reels." },
  { icon: TrendingUp, title: "It learns what works", desc: "On Pro and Studio: when a video does well, we work out why, and the next batch does more of it." },
];

export default function StepsList() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.utils.toArray<HTMLElement>("[data-card]").forEach((el) => {
          gsap.from(el, {
            y: 24,
            opacity: 0,
            duration: 0.5,
            ease: "power3.out",
            scrollTrigger: { trigger: el, start: "top 85%", once: true },
          });
        });
      });
    },
    { scope: root },
  );

  return (
    <section ref={root} id="steps" className="steps-list px-6 py-16">
      <h2 className="text-center font-display text-[32px] font-black text-white">How it works</h2>
      <div className="mx-auto mt-8 flex max-w-[520px] flex-col gap-3">
        {STEPS.map(({ icon: Icon, title, desc }, i) => (
          <div key={title} data-card className="rounded-[18px] border border-line bg-surface p-5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-bold tracking-[.2em] text-muted">0{i + 1}</span>
              <Icon size={18} className="text-muted" />
            </div>
            <h3 className="mt-2 font-display text-[22px] font-black text-white">{title}</h3>
            <p className="mt-1 text-[15px] text-muted">{desc}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
