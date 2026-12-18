"use client";

import { useState, type PointerEvent } from "react";
import { leaveText } from "@/lib/data/retention";
import type { PlatformStats } from "@/lib/data/types";

/** How long people watched one video on one platform: the curve, else the average, else an empty state. */
export default function RetentionChart({ stats, label }: { stats?: PlatformStats; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const c = stats?.retention ?? [];
  if (c.length < 2) {
    return stats?.avgViewDurationS ? (
      <p className="text-sm text-muted">
        Average watch time: <span className="font-semibold tabular-nums text-text">{stats.avgViewDurationS.toFixed(1)} s</span> (estimate). We have no second-by-second numbers for this post, so we can&apos;t say where people left.
      </p>
    ) : (
      <p className="text-sm text-muted">No watch numbers yet. They usually arrive 1 to 3 days after posting.</p>
    );
  }

  const end = c[c.length - 1]!.s;
  const top = Math.max(100, ...c.map((p) => p.pct)); // replays can pass 100
  const x = (s: number) => (s / end) * 100;
  const y = (pct: number) => 100 - (pct / top) * 100;
  const near = (s: number) => c.reduce((a, b) => (Math.abs(b.s - s) < Math.abs(a.s - s) ? b : a));
  const drop = stats?.drops?.[0];
  const at = drop && near(drop.fromS);
  const tip = hover === null ? null : c[hover];
  const text = leaveText(stats?.drops);

  const move = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setHover(c.indexOf(near(((e.clientX - r.left) / r.width) * end)));
  };

  return (
    <figure>
      <div className="grid grid-cols-[34px_1fr] gap-x-2 text-[11px] tabular-nums text-muted">
        <div aria-hidden className="flex h-28 flex-col justify-between text-right leading-none"><span>{Math.round(top)}%</span><span>0%</span></div>
        <div role="img" aria-label={`${label}: viewers still watching, second by second. ${text}`} className="relative h-28 touch-pan-y" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden className="absolute inset-0 size-full overflow-visible">
            {[0, 50, 100].map((g) => <line key={g} x1="0" x2="100" y1={g} y2={g} stroke="var(--line)" vectorEffect="non-scaling-stroke" />)}
            <polyline points={c.map((p) => `${x(p.s)},${y(p.pct)}`).join(" ")} fill="none" stroke="rgba(255,255,255,0.8)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            {at && <line x1={x(at.s)} x2={x(at.s)} y1="0" y2="100" stroke="#fcd34d" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
            {tip && <line x1={x(tip.s)} x2={x(tip.s)} y1="0" y2="100" stroke="rgba(255,255,255,0.35)" vectorEffect="non-scaling-stroke" />}
          </svg>
          {at && (
            <>
              <span aria-hidden className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-300 ring-2 ring-surface" style={{ left: `${x(at.s)}%`, top: `${y(at.pct)}%` }} />
              {!tip && <span aria-hidden className={`absolute top-0 whitespace-nowrap px-1.5 font-semibold text-text ${x(at.s) > 60 ? "-translate-x-full" : ""}`} style={{ left: `${x(at.s)}%` }}>{drop.lostPct}% left here</span>}
            </>
          )}
          {tip && (
            <span aria-hidden className={`pointer-events-none absolute top-0 whitespace-nowrap rounded-md border border-line bg-bg px-1.5 py-0.5 text-text ${x(tip.s) > 60 ? "-translate-x-full" : ""}`} style={{ left: `${x(tip.s)}%` }}>
              {tip.s} s: {tip.pct}% watching
            </span>
          )}
        </div>
        <span />
        <div aria-hidden className="mt-1 flex justify-between"><span>0 s</span><span>{Math.round(end)} s</span></div>
      </div>
      <figcaption className="mt-2 text-sm">{text}</figcaption>
      <div className="sr-only"><table>
        <caption>{label}: viewers still watching</caption>
        <thead><tr><th>Second</th><th>Still watching</th></tr></thead>
        <tbody>{c.map((p) => <tr key={p.s}><td>{p.s}</td><td>{p.pct}%</td></tr>)}</tbody>
      </table></div>
    </figure>
  );
}
