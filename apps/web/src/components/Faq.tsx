"use client";

import { useRef } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { Plus } from "lucide-react";
import { SIGNUP_HREF } from "@/lib/site";
import CtaButton from "./CtaButton";
import ScrollWords from "./ScrollWords";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const QA = [
  ["Do I need to keep my PC on?", "Only while recording. Once a week you hit Make videos with Studio open. Posting runs on our servers, even when your PC is off."],
  ["Why do I need a PC?", "Your videos are made by playing your game in Roblox Studio, and Studio runs on a computer. A small app on your PC does the recording. Approving, scheduling and stats work from your phone."],
  ["Does it change anything in my game?", "No. It only plays and films your game. It never edits, saves or publishes your place."],
  ["Which platforms does it post to?", "TikTok, YouTube Shorts and Instagram Reels. Each post gets its own caption and hashtags."],
  ["Can I check videos before they go live?", "Yes. Every video waits for your OK by default. Turn on autopilot for a game once you trust it."],
  ["I have more than one game. Is that extra?", "No. Connect as many games as you want. They share your monthly videos, and you can add video packs anytime."],
  ["Can I cancel?", "Anytime, in two clicks from your billing page. No contracts."],
  ["What if I forget to cancel?", "You won't get surprised. We email you 3 days before every renewal, and cancelling takes two clicks."],
  ["Who can sign up?", "Anyone can try the free video. You must be 18 or older to buy a plan."],
];

export default function Faq() {
  const root = useRef<HTMLElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add({ motion: "(prefers-reduced-motion: no-preference)", reduce: "(prefers-reduced-motion: reduce)" }, (ctx) => {
        if (!ctx.conditions?.motion) return;
        gsap.from("[data-qa]", {
          y: 24,
          opacity: 0,
          ease: "none",
          stagger: 0.1,
          scrollTrigger: { trigger: ".faq", start: "top 85%", end: "top 50%", scrub: true },
        });
      });
    },
    { scope: root },
  );

  return (
    <section ref={root} id="faq" className="mx-auto max-w-[1200px] px-6 py-20 md:py-[120px]">
      <style>{`
        .faq details::details-content{block-size:0;overflow:hidden;transition:block-size .25s ease,content-visibility .25s allow-discrete}
        .faq details[open]::details-content{block-size:auto}
        .faq details[open] .faq-plus{transform:rotate(45deg)}
        .faq summary::-webkit-details-marker{display:none}
        .faq-idx{transition:color .2s}
        .faq details[open] .faq-idx,.faq details:hover .faq-idx{color:#fff}
      `}</style>
      <ScrollWords
        as="h2"
        text="Questions"
        className="text-center font-display text-[clamp(32px,4vw,52px)] font-black leading-tight tracking-[-0.03em] text-white"
      />
      <div className="faq mx-auto mt-12 max-w-[720px]">
        {QA.map(([q, a], i) => (
          <details data-qa key={q} className="border-b border-line py-5" style={{ interpolateSize: "allow-keywords" } as React.CSSProperties}>
            <summary className="flex cursor-pointer list-none items-center gap-4 text-[17px] font-bold text-white">
              <span className="faq-idx w-6 shrink-0 text-[13px] tabular-nums text-muted">{String(i + 1).padStart(2, "0")}</span>
              <span className="flex-1">{q}</span>
              <Plus size={18} className="faq-plus shrink-0 transition-transform duration-200" />
            </summary>
            <p className="mt-2.5 pl-10 text-[15px] text-muted">{a}</p>
          </details>
        ))}
      </div>
      <div data-fade className="mt-12 flex justify-center">
        <CtaButton href={SIGNUP_HREF} size="lg">Get your free video</CtaButton>
      </div>
    </section>
  );
}
