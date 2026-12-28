"use client";

import { useLayoutEffect, useRef } from "react";
import { useParams } from "next/navigation";
import { useDashboard, useGameData } from "@/lib/data/store";
import { dayKey, formatDay, formatTime } from "@bloxreel/shared";
import { reducedMotion } from "@/lib/motion";
import Menu from "./Menu";
import Odometer from "./Odometer";
import PostProblems from "./PostProblems";
import VideoThumb from "./VideoThumb";
import { Card, Empty, ErrorState, ListSkeleton, PlatformIcon, useBusy } from "./ui";

/** FLIP: rows that changed position slide from where they were (transform only). */
function useFlip(key: string) {
  const ref = useRef<HTMLDivElement>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const base = root.getBoundingClientRect().top;
    const next = new Map<string, number>();
    root.querySelectorAll<HTMLElement>("[data-flip]").forEach((el) => {
      const id = el.dataset.flip!;
      const t = el.getBoundingClientRect().top - base;
      const p = tops.current.get(id);
      next.set(id, t);
      if (p !== undefined && Math.abs(p - t) > 1 && !reducedMotion())
        el.animate([{ transform: `translateY(${p - t}px)` }, { transform: "none" }], { duration: 200, easing: "cubic-bezier(0.2,0.8,0.2,1)" });
    });
    tops.current = next;
  }, [key]);
  return ref;
}

export default function ScheduledView() {
  const { gameId } = useParams<{ gameId: string }>();
  const d = useDashboard();
  const { game, scheduled: approved } = useGameData(gameId);
  const scheduled = approved.filter((s) => s.posts.length); // posts still loading have no time yet
  const [busy, run] = useBusy();
  const list = useFlip(scheduled.map((s) => `${s.video.id}@${s.slotAt}`).join());

  if (d.status === "error") return <ErrorState onRetry={d.reload} what="scheduled posts" />;
  if (d.status === "loading" || !game) return <ListSkeleton />;
  if (!scheduled.length) return <Empty title="Nothing scheduled" text="Approve videos and they show up here with their posting time." />;

  const tz = game.settings.timezone;
  const last = scheduled[scheduled.length - 1].slotAt;
  const days = Math.max(1, Math.ceil((last - d.now) / 86_400_000));
  const groups: { key: string; label: string; items: typeof scheduled }[] = [];
  for (const s of scheduled) {
    const key = dayKey(s.slotAt, tz);
    const g = groups.find((x) => x.key === key);
    if (g) g.items.push(s);
    else groups.push({ key, label: formatDay(s.slotAt, d.now, tz), items: [s] });
  }

  return (
    <div>
      <Card className="mb-6 p-5">
        <p className="font-display text-lg font-extrabold">
          <Odometer value={scheduled.length} /> {scheduled.length === 1 ? "post" : "posts"} scheduled <span className="font-sans text-sm font-medium text-muted">· runs out {formatDay(last, d.now, tz)}</span>
        </p>
        <div role="progressbar" aria-label="Days of posts scheduled" aria-valuemin={0} aria-valuemax={14} aria-valuenow={Math.min(days, 14)} className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
          <div className="h-full origin-left rounded-full bg-white/70 transition-transform duration-300 ease-out" style={{ transform: `scaleX(${Math.min(1, days / 14)})` }} />
        </div>
        <p className="mt-2 text-xs tabular-nums text-muted">{days} of 14 days covered</p>
      </Card>

      <div ref={list} className="flex flex-col gap-6">
        {groups.map((g) => (
          <section key={g.key} aria-label={g.label}>
            <h2 className="mb-2 px-1 text-sm font-semibold text-muted">{g.label}</h2>
            <ul className="flex flex-col gap-2">
              {g.items.map((s) => {
                const i = scheduled.indexOf(s);
                const post = s.posts[0];
                const failed = s.posts.some((p) => p.status === "failed");
                return (
                  <li key={s.video.id} data-flip={s.video.id} className="flex flex-wrap items-center gap-3 rounded-[20px] border border-line bg-surface p-2">
                    <span className="w-10 shrink-0 overflow-hidden rounded-[12px]"><VideoThumb id={s.video.id} hookText={s.video.hookText} /></span>
                    <span className="line-clamp-2 min-w-0 flex-1 wrap-anywhere text-sm font-semibold">{s.video.hookText}</span>
                    <span className="hidden items-center gap-1.5 text-muted sm:flex">
                      {s.posts.map((p) => <PlatformIcon key={p.id} platform={p.platform} size={14} />)}
                    </span>
                    <span className="w-20 shrink-0 text-right text-sm font-semibold tabular-nums">{formatTime(s.slotAt, tz)}</span>
                    <Menu
                      label={`Actions for ${s.video.hookText}`}
                      items={[
                        { label: failed ? "Try again now" : "Post now", disabled: busy, onSelect: () => void run(() => d.postNow(post.id)) },
                        { label: "Move earlier", disabled: busy || i === 0, onSelect: () => void run(() => d.moveSlot(post.id, -1)) },
                        { label: "Move later", disabled: busy || i === scheduled.length - 1, onSelect: () => void run(() => d.moveSlot(post.id, 1)) },
                        { label: "Unschedule", danger: true, disabled: busy, onSelect: () => void run(() => d.unschedule(post.id)) },
                      ]}
                    />
                    <PostProblems posts={s.posts} />
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
