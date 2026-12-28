"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { useDashboard, useGameData } from "@/lib/data/store";
import Odometer from "./Odometer";
import PostProblems from "./PostProblems";
import VideoThumb from "./VideoThumb";
import { Empty, ErrorState, PlatformIcon, Skeleton } from "./ui";

const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);

function Sparkline({ series }: { series: number[] }) {
  const max = Math.max(...series, 1);
  const line = series.length === 1 ? [series[0]!, series[0]!] : series; // one reading still shows, as a flat line
  const pts = line.map((v, i) => `${(i / Math.max(line.length - 1, 1)) * 100},${26 - (v / max) * 24}`).join(" ");
  return (
    <svg viewBox="0 0 100 28" role="img" aria-label="Views over time" className="h-7 w-full text-muted">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export default function PostedView() {
  const { gameId } = useParams<{ gameId: string }>();
  const d = useDashboard();
  const { game, posted } = useGameData(gameId);
  const [sort, setSort] = useState<"new" | "views">("new");

  if (d.status === "error") return <ErrorState onRetry={d.reload} what="posted videos" />;
  if (d.status === "loading" || !game)
    return (
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,180px)]">
        {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="aspect-[9/16] rounded-[20px] sm:w-[180px]" />)}
      </div>
    );
  if (!posted.length) return <Empty title="Nothing posted yet" text="Posted videos and their views show up here." />;

  const week = posted.filter((p) => p.postedAt >= d.now - 7 * 86_400_000).reduce((n, p) => n + p.views, 0);
  const rows = [...posted].sort((a, b) => (sort === "views" ? b.views - a.views : b.postedAt - a.postedAt));

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted">Total views this week</p>
          <p className="font-display text-5xl font-black tracking-tight"><Odometer value={week} /></p>
        </div>
        <label className="flex items-center gap-2 text-sm text-muted">
          Sort
          <select value={sort} onChange={(e) => setSort(e.target.value as "new" | "views")} className="field">
            <option value="new">Newest</option>
            <option value="views">Most views</option>
          </select>
        </label>
      </div>
      <ul className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,180px)]">
        {rows.map((p, i) => (
          <li key={p.video.id} style={{ "--i": Math.min(i, 12) } as React.CSSProperties} className="anim-item rounded-[20px] border border-line bg-surface p-2">
            <span className="block overflow-hidden rounded-[12px]"><VideoThumb id={p.video.id} hookText={p.video.hookText} /></span>
            <p className="mt-2 line-clamp-2 wrap-anywhere px-1 text-sm font-semibold leading-snug">{p.video.hookText}</p>
            <p className="px-1 font-display text-lg font-black"><Odometer value={p.views} /> <span className="font-sans text-xs font-medium text-muted">views</span></p>
            <div className="flex flex-wrap gap-1.5 px-1 pt-1">
              {Object.entries(p.stats.perPlatform).map(([pl, s]) => (
                <span key={pl} className="inline-flex items-center gap-1 rounded-full bg-white/[0.07] px-2 py-0.5 text-xs font-semibold tabular-nums text-muted">
                  <PlatformIcon platform={pl as "youtube"} size={11} /> {compact(s!.views)}
                </span>
              ))}
            </div>
            <PostProblems posts={p.posts} />
            <div className="px-1 pb-1 pt-2"><Sparkline series={p.stats.series} /></div>
          </li>
        ))}
      </ul>
    </div>
  );
}
