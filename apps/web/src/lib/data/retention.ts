import type { Drop, PlatformStats } from "./types";

type Curve = NonNullable<PlatformStats["retention"]>;

/** One point per second is all the small chart can show; keeps the dashboard answer (and its cached copy) small. */
export function thinCurve(c: Curve): Curve {
  const out: Curve = [];
  c.forEach((p, i) => {
    if (!out.length || p.s - out[out.length - 1]!.s >= 1 || i === c.length - 1) out.push({ s: Math.round(p.s * 10) / 10, pct: Math.round(p.pct) });
  });
  return out;
}

/**
 * Views summed over the posts of one video, one entry per checkpoint up to the last one any post has, so a
 * checkpoint that is still to come is not drawn as a drop to 0. A post without it counts with its latest views.
 * Each post's rows come oldest first; `at` is the checkpoint's index.
 */
export function viewSeries(posts: { at: number; views?: number }[][]): number[] {
  const length = Math.max(0, ...posts.flat().map((r) => r.at + 1));
  return Array.from({ length }, (_, i) => posts.reduce((n, rows) => n + (rows.findLast((r) => r.at <= i && r.views !== undefined)?.views ?? 0), 0));
}

/** "line 2 'So he tries running' (attempt), shot 3" -> "'So he tries running'". Without on-screen text: what the study blames. */
const during = (d: Drop) => /'.+'(?= \([^()]*\))/.exec(d.onScreen)?.[0] ?? d.cause;

/** One plain sentence under the chart. */
export function leaveText(drops: Drop[] | undefined): string {
  if (!drops) return "Not enough views yet to say where people leave.";
  if (!drops.length) return "No single spot where people left more than usual.";
  return `Most people left at ${Math.round(drops[0]!.fromS)} s, during ${during(drops[0]!)}.`;
}
