"use client";

import { Heart, MessageCircle, Music2, Share2 } from "lucide-react";
import type { ReactNode } from "react";
import FakeShort from "@/components/FakeShort";
import PlatformBadge from "./PlatformBadge";
import ViewCounter from "./ViewCounter";

type Props = {
  scene: "obby" | "simulator" | "tycoon";
  cinematicIntro?: boolean;
  platform: "tiktok" | "shorts" | "reels";
  caption: string;
  handle: string;
  viewsStart: number;
  className?: string;
  label: string;
  children?: ReactNode;
  paused?: boolean;
};

const RAIL = [
  [Heart, "12.1K"],
  [MessageCircle, "843"],
  [Share2, "2.4K"],
] as const;

export default function Phone({
  scene,
  cinematicIntro,
  platform,
  caption,
  handle,
  viewsStart,
  className = "w-[260px]",
  label,
  children,
  paused,
}: Props) {
  // inside the shorthand: React warns when it is mixed with animationPlayState
  const play = paused ? "paused" : "running";
  return (
    <div
      role="img"
      aria-label={label}
      className={`${className} aspect-[9/19] rounded-[44px] border border-white/[.12] bg-[#050505] p-[10px] shadow-[0_30px_80px_-20px_rgba(0,0,0,.8),inset_0_0_0_1px_rgba(255,255,255,.04)]`}
    >
      <div className="relative h-full w-full overflow-hidden rounded-[34px] [contain:layout_paint]">
        <div aria-hidden className="absolute inset-0">
          <FakeShort scene={scene} cinematicIntro={cinematicIntro} paused={paused} />
          <div className="absolute left-1/2 top-2 z-10 h-5 w-[70px] -translate-x-1/2 rounded-full bg-black" />
          <div className="absolute inset-x-3 top-[34px] flex items-center justify-between">
            <span data-badge className="inline-flex">
              <PlatformBadge platform={platform} />
            </span>
            <ViewCounter start={viewsStart} />
          </div>
          <div className="absolute inset-x-0 top-[38%] flex justify-center">
            <p
              className="max-w-[85%] text-center font-display text-[22px] font-black uppercase leading-[1.05] text-white [paint-order:stroke_fill] [-webkit-text-stroke:5px_#000]"
              style={{ animation: `caption-pop 2.4s infinite ${play}` }}
            >
              {caption}
            </p>
          </div>
          <div className="absolute bottom-[90px] right-[10px] flex flex-col items-center gap-[14px]">
            {RAIL.map(([Icon, n]) => (
              <div key={n} className="flex flex-col items-center gap-0.5">
                <Icon size={22} color="#fff" style={{ filter: "drop-shadow(0 1px 3px rgba(0,0,0,.6))" }} />
                <span className="text-[11px] font-bold text-white">{n}</span>
              </div>
            ))}
          </div>
          <div className="absolute bottom-[22px] left-3 right-14 flex flex-col gap-1">
            <span className="text-[13px] font-bold text-white">{handle}</span>
            <span className="truncate text-[12px] text-white/80">new update is crazy #roblox #fyp</span>
            <span className="block overflow-hidden whitespace-nowrap text-[11px] text-white/70">
              <span className="inline-flex items-center gap-1" style={{ animation: `marquee 8s linear infinite ${play}` }}>
                <Music2 size={10} aria-hidden /> upbeat track · free music
              </span>
            </span>
          </div>
          <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/25">
            <div className="h-full bg-white" style={{ animation: `progress 9s linear infinite ${play}` }} />
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}
