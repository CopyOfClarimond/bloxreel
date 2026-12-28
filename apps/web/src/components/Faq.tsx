"use client";

import { useRef } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useGSAP } from "@gsap/react";
import { Plus } from "lucide-react";
import ScrollWords from "./ScrollWords";

gsap.registerPlugin(ScrollTrigger, useGSAP);

const QA = [
  ["Do I need to keep my PC on?", "Only while recording. Once a week you hit Make videos with Studio open. Posting runs on our servers, even when your PC is off."],
  ["Why do I need a PC?", "Your videos are made by playing your game in Roblox Studio, and Studio runs on a computer. A small app on your PC does the recording. Approving, scheduling and stats work from your phone."],
  ["Does it change anything in my game?", "No. It only plays and films your game. It never edits, saves or publishes your place. Filming presses Play in Studio, so your game's own scripts run. If Studio API access is on, they can write to live data, like any playtest."],
  ["Which platforms does it post to?", "TikTok, YouTube Shorts and Instagram Reels. Each post gets its own caption and hashtags."],
  ["Can I check videos before they go live?", "Yes. Every video waits for your OK by default. Turn on autopilot for a game once you trust it."],
  ["What is the intro template?", "A title of about a second and a half with your game's name and a sound, made without AI. Every paid plan has it. It is off until you switch it on for a game, because a video should open on the story."],
  ["I have more than one game. Is that extra?", "No. Your games share your monthly videos: up to 2 games on Starter, 3 on Pro and as many as you want on Studio. You can add video packs to any plan."],
  ["Can each game have its own channels?", "On Studio, yes. It has two sets of accounts, each with one TikTok, one YouTube and one Instagram, and every game picks the set it posts to. Starter and Pro have one set for all games."],
  ["Can I switch plans?", "Yes, on your billing page. Going up works anytime: you pay the difference for the days left and get the extra videos for those days right away. On a monthly plan you can also go down anytime. On a yearly plan you can go down in the last month of the year you paid for. Going down costs nothing, keeps the videos you still have this month and gives no money back. Games over the smaller plan's limit stay in your account but can't film."],
  ["Can I cancel?", "Anytime, online, from your billing page. No contracts. You keep your plan until the end of the period you paid for."],
  ["Can I get a refund?", "Your first video and 2 better versions of it are free, so you see the result before you pay. If a video fails, its credit comes back by itself. Payment refunds are handled by Paddle, our payment partner. Our Refund Policy, linked at the bottom of the page, has the details."],
  ["What if I forget to cancel?", "We email you 3 days before every renewal, so you have time to cancel or pause first."],
  ["What is free, exactly?", "1 free video, then 2 better versions of it: you say what to change, we remake it. You can watch and download each one for 7 days. They have a watermark and we don't post them. No card needed. Posting, without the watermark, needs a plan or a video pack."],
  ["What do the bigger plans add?", "Every plan posts for you and shows the stats of every post. Pro also learns from your stats, researches fresh video ideas every week, gives 3 changes per video and up to 2 posts a day per game. Studio also lets you tell it what to make, with 5 changes per video, up to 3 posts a day per game, unlimited games and two sets of channels."],
  ["Will my game go viral?", "Nobody can promise that. We post steadily, show you how each video did, and on Pro and Studio plan the next ones around what worked."],
  ["Who can sign up?", "Anyone aged 13 or older can make an account and make the free videos. You must be 18 or older to buy a plan."],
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
      `}</style>
      <ScrollWords
        as="h2"
        text="Questions"
        className="text-center font-display text-[clamp(32px,4vw,52px)] font-black leading-tight tracking-[-0.03em] text-white"
      />
      <div className="faq mx-auto mt-12 max-w-[720px]">
        {QA.map(([q, a]) => (
          <details data-qa key={q} className="border-b border-line py-5" style={{ interpolateSize: "allow-keywords" } as React.CSSProperties}>
            <summary className="flex cursor-pointer list-none items-center gap-4 text-[17px] font-bold text-white">
              <span className="flex-1">{q}</span>
              <Plus size={18} className="faq-plus shrink-0 transition-transform duration-200" />
            </summary>
            <p className="mt-2.5 text-[15px] text-muted">{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
