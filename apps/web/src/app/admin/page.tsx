import Link from "next/link";
import { requireAdmin } from "@/lib/admin/guard";
import { getOverview } from "@/lib/admin/data";
import { isDemo } from "@/lib/env";
import { fmtTime, mockReviews } from "@/lib/admin/mock";
import KillSwitch from "./KillSwitch";
import { Card, Pill } from "./ui";

export const instant = false; // private admin page, blocking render is fine

function SpendChart({ data }: { data: number[] }) {
  const w = 480, h = 140, bw = w / 24, max = Math.max(...data, 1);
  return (
    <figure>
      <svg viewBox={`0 0 ${w} ${h + 18}`} role="img" aria-labelledby="spend-t" className="w-full">
        <title id="spend-t">AI spend by hour today, in dollars</title>
        {data.map((v, i) => (
          <g key={i}>
            <rect x={i * bw + 2} y={h - (v / max) * h} width={bw - 4} height={(v / max) * h} rx={3} className="fill-accent" />
            {i % 6 === 0 && <text x={i * bw + bw / 2} y={h + 13} textAnchor="middle" className="fill-muted text-[9px]">{i}h</text>}
          </g>
        ))}
      </svg>
      <div className="sr-only"><table>
        <caption>AI spend by hour today</caption>
        <thead><tr><th>Hour</th><th>Spend $</th></tr></thead>
        <tbody>{data.map((v, i) => <tr key={i}><td>{i}:00</td><td>{v.toFixed(2)}</td></tr>)}</tbody>
      </table></div>
    </figure>
  );
}

export default async function Overview() {
  await requireAdmin();
  const { users, failed, spendByHour, videosToday, spendAlert: SPEND_ALERT, kill, killBySpend, introFails } = await getOverview();
  const spend = spendByHour.reduce((a, b) => a + b, 0);
  const ratio = spend / SPEND_ALERT;
  const paying = users.filter((u) => u.plan !== "none" && u.status !== "blocked");
  const mrr = Math.round(paying.reduce((a, u) => a + u.mrr, 0));
  const tone = ratio > 1 ? "border-red-400/50 bg-red-500/10" : ratio > 0.8 ? "border-amber-400/50 bg-amber-500/10" : "border-line bg-surface";
  const tile = "rounded-[20px] border p-5 shadow-card";
  const stats: [string, string][] = [["Users", String(users.length)], ["Paying", String(paying.length)], ["MRR", `$${mrr}`], ["Videos today", String(videosToday)]];

  return (
    <div className="space-y-6">
      <h1 className="text-balance text-2xl font-bold">Overview</h1>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {stats.map(([k, v]) => (
          <div key={k} className={`${tile} border-line bg-surface`}>
            <p className="text-sm text-muted">{k}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{v}</p>
          </div>
        ))}
        <div className={`${tile} ${tone}`}>
          <p className="text-sm text-muted">AI spend today</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">${spend.toFixed(2)} <span className="text-sm font-normal text-muted">/ ${SPEND_ALERT}</span></p>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 text-balance text-lg font-semibold">AI spend by hour</h2>
          <SpendChart data={spendByHour} />
        </Card>
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-balance text-lg font-semibold">Failed posts</h2>
            <Link href="/admin/posts" className="text-sm text-muted hover:text-text">View all</Link>
          </div>
          <ul className="divide-y divide-line text-sm">
            {failed.map((p) => (
              <li key={p.id} className="py-2">
                <span className="font-medium">{p.platform}</span> <span className="text-muted">{p.user}</span>
                <p className="text-muted">{p.error} · <span className="tabular-nums">{fmtTime(p.time)}</span></p>
              </li>
            ))}
            {!failed.length && <li className="py-2 text-muted">No failed posts.</li>}
          </ul>
        </Card>
        {introFails.length > 0 && <Card>
          <h2 className="mb-3 text-balance text-lg font-semibold">Failed AI intros, last 7 days</h2>
          <ul className="divide-y divide-line text-sm">
            {introFails.map((j) => <li key={j.id} className="py-2 text-muted">{j.error} · <span className="tabular-nums">{fmtTime(j.time)}</span></li>)}
          </ul>
        </Card>}
        {isDemo && <Card>
          <h2 className="mb-3 text-balance text-lg font-semibold">Platform reviews</h2>
          <ul className="divide-y divide-line text-sm">
            {mockReviews.map((r) => (
              <li key={r.name} className="flex items-center justify-between py-2">
                {r.name}
                <Pill tone={r.status === "In review" ? "warn" : "muted"}>{r.status}</Pill>
              </li>
            ))}
          </ul>
        </Card>}
        <KillSwitch initial={kill} bySpend={killBySpend} />
      </div>
    </div>
  );
}
