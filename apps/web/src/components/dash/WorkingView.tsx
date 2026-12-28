"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowDown, ArrowUp, Copy, FlaskConical, Lock, Minus } from "lucide-react";
import { toast } from "sonner";
import { FORMATS, learns, PLANS, PLATFORM_RULES, type PlanId } from "@bloxreel/shared";
import { upgradeHref } from "@/lib/data/plan";
import { useDashboard, useGameData } from "@/lib/data/store";
import Odometer from "./Odometer";
import RetentionChart from "./RetentionChart";
import { Card, Chip, ErrorState, PlatformIcon, Skeleton } from "./ui";

const WEEK = 7 * 86_400_000;
const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
const MIN_POSTS = 5;

type Row = { views: number; shares: number; durs: number[]; postedAt: number; format: string; hook: string; id: string };
const sum = (rows: Row[], k: "views" | "shares") => rows.reduce((n, r) => n + r[k], 0);
const avgDur = (rows: Row[]) => {
  const all = rows.flatMap((r) => r.durs);
  return all.length ? all.reduce((a, b) => a + b, 0) / all.length : 0;
};

/** Arrow + colour + sign, so the direction never depends on colour alone. */
function Delta({ cur, prev }: { cur: number; prev: number }) {
  if (!prev) return <Chip>{cur ? "New" : "No data"}</Chip>;
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return <Chip><Minus size={12} aria-hidden /> 0%</Chip>;
  const up = pct > 0;
  return (
    <Chip tone={up ? "green" : "red"}>
      {up ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />}
      {up ? "+" : "-"}{Math.abs(pct)}%
      <span className="sr-only">{up ? "up" : "down"} from last week</span>
    </Chip>
  );
}

function Stat({ label, value, suffix, delta }: { label: string; value: number; suffix?: string; delta: ReactNode }) {
  return (
    <Card className="p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 font-display text-4xl font-black tracking-tight"><Odometer value={value} />{suffix}</p>
      <div className="mt-2">{delta}</div>
    </Card>
  );
}

function Ring({ n }: { n: number }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative size-24" role="img" aria-label={`${n} of ${MIN_POSTS} videos posted`}>
      <svg viewBox="0 0 80 80" className="size-full -rotate-90" aria-hidden>
        <circle cx="40" cy="40" r={r} fill="none" stroke="rgba(11,37,64,0.12)" strokeWidth="8" />
        <circle
          cx="40" cy="40" r={r} fill="none" stroke="currentColor" strokeWidth="8" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - n / MIN_POSTS)} className="text-white transition-[stroke-dashoffset] duration-200 ease-out"
        />
      </svg>
      <span aria-hidden className="absolute inset-0 grid place-items-center font-display text-2xl font-black tabular-nums">{n}/{MIN_POSTS}</span>
    </div>
  );
}

type Posted = ReturnType<typeof useGameData>["posted"];

function WhereTheyLeave({ posted }: { posted: Posted }) {
  const [n, setN] = useState(3);
  if (!posted.length) return null;
  return (
    <section aria-labelledby="w-leave">
      <h2 id="w-leave" className="mb-1 font-display text-lg font-extrabold">Where people leave</h2>
      <p className="mb-3 text-sm text-muted">How many viewers are still watching at each second, newest videos first.</p>
      <ul className="flex flex-col gap-4">
        {posted.slice(0, n).map(({ video, posts, stats }) => (
          <li key={video.id}>
            <Card className="p-4">
              <h3 className="wrap-anywhere font-semibold leading-snug">{video.hookText || "Untitled video"}</h3>
              <div className="mt-3 grid gap-x-8 gap-y-5 md:grid-cols-2">
                {posts.filter((p) => p.status === "published").map((p) => {
                  const name = PLATFORM_RULES[p.platform].label;
                  return (
                    <div key={p.id} className="min-w-0">
                      <p className="mb-2 flex items-center gap-2 text-sm font-semibold"><span aria-hidden><PlatformIcon platform={p.platform} /></span> {name}</p>
                      <RetentionChart stats={stats.perPlatform[p.platform]} label={`${video.hookText}, ${name}`} />
                    </div>
                  );
                })}
              </div>
            </Card>
          </li>
        ))}
      </ul>
      {posted.length > n && <button type="button" onClick={() => setN(n + 5)} className="btn btn-quiet mt-4">Show more videos</button>}
    </section>
  );
}

/** Stands where the lessons and drop-offs are on Pro. No blurred stand-ins: there is nothing behind it. */
function LearningLocked({ plan }: { plan: PlanId | null }) {
  return (
    <Card className="flex flex-col items-start gap-3 p-5">
      <h2 className="flex items-center gap-2 font-display text-lg font-extrabold"><Lock size={16} aria-hidden /> {PLANS.pro.label} learns from these numbers</h2>
      <p className="text-sm text-muted">It writes down what works for your game, shows where viewers left and why, and plans your next videos from that.</p>
      <Link href={upgradeHref(plan)} className="btn btn-quiet">See plans</Link>
    </Card>
  );
}

export default function WorkingView() {
  const { gameId } = useParams<{ gameId: string }>();
  const d = useDashboard();
  const { game, posted } = useGameData(gameId);
  const { plan } = d.account;
  const learning = learns(plan);
  const lessons = useMemo(() => d.lessons.filter((l) => l.gameId === gameId), [d.lessons, gameId]);

  const rows = useMemo<Row[]>(
    () => posted.map((p) => ({
      id: p.video.id, hook: p.video.hookText, format: p.video.format, views: p.views, postedAt: p.postedAt,
      shares: Object.values(p.stats.perPlatform).reduce((n, s) => n + (s?.shares ?? 0), 0),
      durs: Object.values(p.stats.perPlatform).map((s) => s?.avgViewDurationS ?? 0).filter((s) => s > 0), // 0 = the platform did not say
    })),
    [posted],
  );

  if (d.status === "error") return <ErrorState onRetry={d.reload} what="what's working" />;
  if (d.status === "loading" || !game)
    return <div className="grid gap-4 sm:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-32 rounded-[20px]" />)}</div>;

  if (rows.length < MIN_POSTS)
    return (
      <div className="flex flex-col gap-8">
      <Card className="anim-in flex flex-col items-center gap-4 px-6 py-12 text-center">
        <Ring n={rows.length} />
        <h2 className="font-display text-xl font-black">{learning ? "We learn" : "Your best videos show up"} after your first {MIN_POSTS} posts</h2>
        <p className="max-w-sm text-sm text-muted">{rows.length} of {MIN_POSTS} posted. Once there are enough views to compare, {learning ? "lessons and best formats" : "this week's numbers and your best formats"} show up here.</p>
      </Card>
      {learning ? <WhereTheyLeave posted={posted} /> : <LearningLocked plan={plan} />}
      </div>
    );

  const thisW = rows.filter((r) => r.postedAt >= d.now - WEEK);
  const lastW = rows.filter((r) => r.postedAt < d.now - WEEK && r.postedAt >= d.now - 2 * WEEK);

  // Object.groupBy is missing in Safari before 17.4.
  const formats = new Map<string, Row[]>();
  for (const r of rows) formats.set(r.format, [...(formats.get(r.format) ?? []), r]);
  const byFormat = [...formats]
    .map(([id, rs]) => ({ id, name: FORMATS.find((f) => f.id === id)?.name ?? id, avg: Math.round(sum(rs, "views") / rs.length), n: rs.length }))
    .sort((a, b) => b.avg - a.avg);
  const maxAvg = Math.max(...byFormat.map((f) => f.avg), 1);
  const hooks = [...rows].sort((a, b) => b.views - a.views).slice(0, 5);
  const tries = [...lessons].filter((l) => l.weight >= 0).sort((a, b) => b.weight - a.weight || b.confidence - a.confidence).slice(0, 3);

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="w-week">
        <h2 id="w-week" className="mb-3 font-display text-lg font-extrabold">This week vs last week</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Stat label="Views" value={sum(thisW, "views")} delta={<Delta cur={sum(thisW, "views")} prev={sum(lastW, "views")} />} />
          <Stat label="Average view time" value={avgDur(thisW)} suffix="s" delta={<Delta cur={avgDur(thisW)} prev={avgDur(lastW)} />} />
          <Stat label="Shares" value={sum(thisW, "shares")} delta={<Delta cur={sum(thisW, "shares")} prev={sum(lastW, "shares")} />} />
        </div>
      </section>

      {!learning ? <LearningLocked plan={plan} /> : <>
      <WhereTheyLeave posted={posted} />

      <section aria-labelledby="w-learn">
        <h2 id="w-learn" className="mb-3 font-display text-lg font-extrabold">What we learned</h2>
        <ul className="grid gap-4 md:grid-cols-2">
          {lessons.map((l, i) => (
            <li key={l.id} style={{ "--i": i } as React.CSSProperties} className="anim-item flex flex-col gap-3 rounded-[20px] border border-line bg-surface p-4">
              <p className="wrap-anywhere font-semibold leading-snug">{l.title}</p>
              <p className="text-xs text-muted tabular-nums">from {l.videos} videos</p>
              <div className="flex items-center gap-2 text-xs text-muted">
                <span>Confidence</span>
                <div role="meter" aria-label="Confidence" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(l.confidence * 100)} className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full origin-left rounded-full bg-white/60 transition-transform duration-200 ease-out" style={{ transform: `scaleX(${l.confidence})` }} />
                </div>
                <span className="tabular-nums">{Math.round(l.confidence * 100)}%</span>
              </div>
              <div className="flex gap-2">
                {([[1, "Use more"], [-1, "Use less"]] as const).map(([w, label]) => (
                  <button
                    key={w} type="button" aria-pressed={l.weight === w} onClick={() => void d.setLessonWeight(l.id, l.weight === w ? 0 : w)}
                    className={`btn btn-quiet !h-8 !px-3 text-xs ${l.weight === w ? "!border-white/50 !bg-white/15" : ""}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
        {!lessons.length && <p className="text-sm text-muted">No lessons yet. We write them once your posts have a few days of views.</p>}
      </section>
      </>}

      <div className="grid gap-8 lg:grid-cols-2">
        <section aria-labelledby="w-fmt">
          <h2 id="w-fmt" className="mb-3 font-display text-lg font-extrabold">Best formats</h2>
          <Card className="p-4">
            <ul aria-hidden className="flex flex-col gap-3">
              {byFormat.map((f) => (
                <li key={f.id} className="grid grid-cols-[110px_1fr_48px] items-center gap-3 text-sm">
                  <span className="truncate">{f.name}</span>
                  <svg viewBox="0 0 100 8" preserveAspectRatio="none" className="h-2 w-full overflow-hidden rounded-full">
                    <rect width="100" height="8" fill="rgba(11,37,64,0.1)" />
                    <rect width={(f.avg / maxAvg) * 100} height="8" fill="rgba(11,37,64,0.75)" />
                  </svg>
                  <span className="text-right font-semibold tabular-nums">{compact(f.avg)}</span>
                </li>
              ))}
            </ul>
            <div className="sr-only"><table>
              <caption>Average views per video by format</caption>
              <thead><tr><th>Format</th><th>Average views</th><th>Videos</th></tr></thead>
              <tbody>{byFormat.map((f) => <tr key={f.id}><td>{f.name}</td><td>{f.avg}</td><td>{f.n}</td></tr>)}</tbody>
            </table></div>
          </Card>
        </section>

        <section aria-labelledby="w-hooks">
          <h2 id="w-hooks" className="mb-3 font-display text-lg font-extrabold">Top hooks</h2>
          <Card className="divide-y divide-line">
            {hooks.map((h) => (
              <div key={h.id} className="flex items-center gap-3 p-3">
                <span className="min-w-0 flex-1 text-sm font-semibold">{h.hook}</span>
                <span className="text-sm tabular-nums text-muted">{compact(h.views)} views</span>
                <button
                  type="button" aria-label={`Copy hook: ${h.hook}`} className="btn btn-quiet size-9 !p-0"
                  onClick={() => navigator.clipboard.writeText(h.hook).then(() => toast.success("Hook copied"), () => toast.error("Couldn't copy"))}
                >
                  <Copy size={14} aria-hidden />
                </button>
              </div>
            ))}
          </Card>
        </section>
      </div>

      {learning && <section aria-labelledby="w-next">
        <h2 id="w-next" className="mb-3 font-display text-lg font-extrabold">Next batch will try</h2>
        <Card className="flex flex-wrap gap-2 p-4">
          {tries.length ? tries.map((l) => <Chip key={l.id} className="min-w-0 wrap-anywhere !whitespace-normal !text-sm !text-text"><FlaskConical size={14} aria-hidden /> {l.experiment || l.title}</Chip>) : <p className="text-sm text-muted">{lessons.length ? <>Nothing yet. Pick &quot;Use more&quot; on a lesson.</> : "New hooks and formats, until we have lessons from your posts."}</p>}
        </Card>
      </section>}
    </div>
  );
}
