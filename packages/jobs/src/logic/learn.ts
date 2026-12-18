import type { LessonAbout, StudyInput, StudyOutput } from "@bloxreel/brain";
import { mergeMetrics, type Metrics, type Platform } from "@bloxreel/platforms";
import type { KillSwitch, Logger } from "../deps";
import { DAY } from "./common";

// The learning loop: stats -> what stood out (pure code) -> lessons (Claude, or the plain numbers without a key).
// Starting thresholds from docs/ANALYTICS.md section 5; they are our own rules, not published ones.
const MIN_VIEWS = 100; // below this a rate is off by more than 10 points
const SOLID_VIEWS = 500;
const MIN_VIDEOS = 3;
const STRONG_SIDE = 5;
const MAX_LESSONS = 12;
const PEERS = 20;
const GAMES_PER_RUN = 100;
const GAMES_PER_READ = 20;
/** Study calls only, per user, rolling 30 days. Above it lessons come from the numbers alone. */
export const STUDY_USD_PER_USER_30D = 1;

type Checkpoint = "24h" | "72h" | "7d";
const CHECKPOINTS: Checkpoint[] = ["24h", "72h", "7d"];

export interface StudyPost {
  id: string;
  videoId: string;
  platform: Platform;
  /** Social account: results are only compared inside one channel. */
  channel: string;
  slotAt: number;
  recipe: unknown;
  durationS: number | null;
  openingSignals: string[];
  stats: { checkpoint: Checkpoint; metrics: Metrics }[];
}
/** studiedAt stays the database's own text: a number would lose digits and save_study compares it exactly. */
export interface StudyGame { gameId: string; userId: string; name: string; timezone: string; studiedAt: string | null }
export interface LessonRow { id: string; text: string; confidence: number; about: string | null; source: "ai" | "stats"; videos: number }
/** One entry per video, so evidence.length is the number of videos. */
export interface Evidence { videoId: string; postIds: string[]; views: number; score: number | null }
export interface LessonWrite { id: string | null; text: string; evidence: Evidence[]; confidence: number; about: LessonAbout; source: "ai" | "stats" }
type Change = { lessons: LessonWrite[]; retire: string[] };
export interface Drop {
  fromS: number; toS: number; lostPct: number;
  /** What this channel's other videos lose at that second. null = too few to say. */
  usualPct: number | null;
  onScreen: string; cause: string;
}

export interface LearnDeps {
  db: {
    getKillSwitch(): Promise<KillSwitch>;
    gamesToStudy(now: number, limit: number): Promise<StudyGame[]>;
    /** Published posts with their stats, by game id. */
    listStudyPosts(gameIds: string[], sinceMs: number): Promise<Map<string, StudyPost[]>>;
    listLessons(gameIds: string[]): Promise<Map<string, LessonRow[]>>;
    studySpend(userIds: string[], sinceMs: number): Promise<Map<string, number>>;
    /** False = another run was first. */
    saveStudy(g: StudyGame, now: number, change: Change, drops: { id: string; drops: Drop[] }[]): Promise<boolean>;
  };
  /** null = no AI key. */
  study: ((userId: string, input: StudyInput) => Promise<{ out: StudyOutput; costUsd: number }>) | null;
  logger: Logger;
  now(): number;
}

// ---------- recipe -> what was on screen when ----------
/** Read loosely: saved videos keep version 1, new ones are version 2, and an odd one must not stop the study. */
type AnyRecipe = Partial<{
  /** Seconds of intro in front of everything else, and what it is when it is not an AI intro. */
  introS: number; introName: "intro title";
  version: number; format: string; hookText: string; lengthS: number; premise: { text?: string }; story: unknown;
  shots: { startS: number; endS: number; speed?: number; freezeEndS?: number }[];
  captions: { text: string; atS: number }[];
  lines: { text: string; atS: number; durS: number; role: string }[];
  music: { energy?: string };
}>;
const recipeOf = (p: { recipe: unknown }) => (p.recipe ?? {}) as AnyRecipe;
const premiseOf = (r: AnyRecipe) => r.hookText ?? r.premise?.text ?? "";

interface Span { startS: number; endS: number }
interface Shot extends Span { speed: number; freezeFromS: number }
interface Line extends Span { text: string; role: string }
type Timeline = { shots: Shot[]; lines: Line[] };

/** Final timeline of the posted video. The version 1 numbers copy packages/editor as those videos were rendered: do not follow later editor changes. */
export function timeline(recipe: unknown): Timeline {
  const r = (recipe ?? {}) as AnyRecipe;
  const lead = r.introS ?? 0;
  const max = lead + (r.lengthS ?? Infinity);
  const v2 = r.version === 2;
  const shots: Shot[] = [];
  let t = lead;
  (r.shots ?? []).forEach((s, i, all) => {
    if (t >= max) return;
    const raw = s.endS - s.startS;
    const speed = v2 ? (s.speed ?? 1) : i > 0 && i < all.length - 1 && raw > 3 ? 1.5 : 1;
    const freezeFromS = t + raw / speed;
    const endS = Math.min(freezeFromS + (v2 ? (s.freezeEndS ?? 0) : 0), max);
    shots.push({ startS: t, endS, speed, freezeFromS });
    t = endS;
  });
  if (v2) return { shots, lines: [
    ...(lead ? [{ startS: 0, endS: lead, text: "", role: r.introName ?? "AI intro" }] : []),
    ...(r.lines ?? []).map((l) => ({ startS: lead + l.atS, endS: lead + l.atS + l.durS, text: l.text, role: l.role })),
  ] };
  const caps = [...(r.captions ?? [])].sort((a, b) => a.atS - b.atS);
  return {
    shots,
    lines: [
      ...(r.hookText ? [{ startS: 0, endS: 2.5, text: r.hookText, role: "hook" }] : []),
      ...caps.map((c, i) => ({ startS: c.atS, endS: Math.min(c.atS + 1.5, caps[i + 1]?.atS ?? Infinity), text: c.text, role: "caption" })),
      ...(t > 2 ? [{ startS: t - 2, endS: t, text: "", role: "end card" }] : []),
    ],
  };
}

/** People react and then swipe, so the second before counts too. */
function seen(tl: Timeline, fromS: number, toS: number): { onScreen: string; cause: string } {
  const overlap = (x: Span) => Math.min(x.endS, toS) - Math.max(x.startS, fromS - 1);
  const top = <T extends Span>(xs: T[]) => xs.filter((x) => overlap(x) > 0).sort((a, b) => overlap(b) - overlap(a))[0];
  const line = top(tl.lines);
  const shot = top(tl.shots);
  const frozen = !!shot && shot.freezeFromS < Math.min(shot.endS, toS);
  const shotText = shot && `shot ${tl.shots.indexOf(shot) + 1}${frozen ? ", frozen" : ""}${shot.speed === 1 ? "" : `, ${shot.speed}x speed`}`;
  const lineText = !line ? "no line" : line.text ? `line ${tl.lines.indexOf(line) + 1} '${line.text}' (${line.role})` : `the ${line.role}`;
  return {
    onScreen: shotText ? `${lineText}, ${shotText}` : lineText,
    cause: line ? (line.role === "hook" || line.role === "end card" || line.role === "AI intro" || line.role === "intro title" ? `the ${line.role}` : `the "${line.role}" line`)
      : frozen ? "a frozen shot" : shot && shot.speed > 1 ? "a sped-up shot" : "a shot with no line",
  };
}

// ---------- numbers ----------
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
function groupBy<T, K>(xs: T[], key: (x: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const x of xs) {
    const k = key(x);
    const g = out.get(k);
    if (g) g.push(x);
    else out.set(k, [x]);
  }
  return out;
}
const byVideo = (rows: Row[]) => groupBy(rows, (r) => r.post.videoId);

type Curve = NonNullable<Metrics["retention"]>;
function at(c: Curve, s: number): number {
  const i = c.findIndex((p) => p.s >= s);
  if (i === 0) return c[0]!.pct;
  if (i < 0) return c[c.length - 1]!.pct;
  const a = c[i - 1]!;
  const b = c[i]!;
  return a.pct + ((b.pct - a.pct) * (s - a.s)) / (b.s - a.s);
}
const WINDOW_S = 2;
const lossAt = (c: Curve, t: number) => (at(c, t) > 0 ? 1 - at(c, t + WINDOW_S) / at(c, t) : 0);
const lastS = (c: Curve) => c[c.length - 1]!.s;

/** The two biggest losses above what the channel's other videos lose at the same second. */
export function findDrops(curve: Curve, views: number, recipe: unknown, others: Curve[]): Drop[] {
  const tl = timeline(recipe);
  const floor = Math.max(0.05, 1 / Math.sqrt(views)); // a smaller gap is noise at this many views
  const found: (Drop & { over: number })[] = [];
  for (let t = 0; t + WINDOW_S <= lastS(curve) - 1; t++) {
    const peers = others.filter((c) => lastS(c) >= t + WINDOW_S);
    const usual = peers.length >= MIN_VIDEOS ? median(peers.map((c) => lossAt(c, t))) : null;
    if (usual === null && t < 3) continue; // every video loses people at the start: without a baseline the hook always gets the blame
    const lost = lossAt(curve, t);
    const over = lost - (usual ?? 0);
    if (over < floor) continue;
    found.push({ fromS: t, toS: t + WINDOW_S, lostPct: Math.round(lost * 100), usualPct: usual === null ? null : Math.round(usual * 100), ...seen(tl, t, t + WINDOW_S), over });
  }
  const out: typeof found = [];
  for (const d of found.sort((a, b) => b.over - a.over)) {
    if (out.length < 2 && out.every((o) => Math.abs(o.fromS - d.fromS) >= WINDOW_S)) out.push(d);
  }
  return out.map(({ over: _, ...d }) => d);
}

export interface Row {
  /** Short name of the post in the digest. */
  ref: string;
  post: StudyPost; m: Metrics; checkpoint: Checkpoint; lengthS: number | null;
  watchedPct: number | null;
  /** No curve: only an average, which never says when people left. */
  estimate: boolean;
  leftBy3sPct: number | null;
  /** 1 = this channel's median at the same age. null = fewer than 2 other posts to compare with. */
  score: number | null; viewScore: number | null;
  drops: Drop[];
}

export function buildRows(posts: StudyPost[]): Row[] {
  const rows = [...posts].sort((a, b) => a.slotAt - b.slotAt).flatMap((post): Omit<Row, "ref">[] => {
    const stats = [...post.stats].sort((a, b) => CHECKPOINTS.indexOf(a.checkpoint) - CHECKPOINTS.indexOf(b.checkpoint));
    const checkpoint = stats[stats.length - 1]?.checkpoint;
    if (!checkpoint || checkpoint === "24h") return [];
    // A later reading can lack the deep numbers an earlier one had.
    const m = stats.reduce<Metrics | null>((old, s) => mergeMetrics(old, s.metrics), null)!;
    if (!(m.views >= MIN_VIEWS)) return [];
    const lengthS = post.durationS ?? recipeOf(post).lengthS ?? null;
    const curve = m.retention?.length ? m.retention : null;
    return [{
      post, m, checkpoint, lengthS,
      watchedPct: m.avgViewPct ?? (m.avgViewDurationS && lengthS ? round((m.avgViewDurationS / lengthS) * 100) : null),
      estimate: !curve,
      leftBy3sPct: m.skipPct ?? (curve && lastS(curve) >= 3 ? Math.max(0, round(100 - at(curve, 3))) : null),
      score: null, viewScore: null, drops: [],
    }];
  }).map((r, i): Row => ({ ref: `p${i + 1}`, ...r }));

  for (const r of rows) {
    const channel = rows.filter((o) => o !== r && o.post.channel === r.post.channel && o.post.platform === r.post.platform);
    const same = channel.filter((o) => o.checkpoint === r.checkpoint).slice(-PEERS);
    if (same.length >= 2) {
      // One viral hit must not decide everything, so views count for at most 4x either way.
      r.viewScore = Math.min(4, Math.max(0.25, r.m.views / median(same.map((o) => o.m.views))));
      const watched = same.flatMap((o) => o.watchedPct || []);
      // Retention counts double: view counts are far less stable.
      r.score = r.watchedPct && watched.length >= 2 ? Math.cbrt((r.watchedPct / median(watched)) ** 2 * r.viewScore) : r.viewScore;
    }
    if (r.m.retention?.length) {
      const others = channel.slice(-PEERS).flatMap((o) => (o.m.retention?.length ? [o.m.retention] : []));
      r.drops = findDrops(r.m.retention, r.m.views, r.post.recipe, others);
    }
  }
  return rows;
}

export interface Contrast {
  about: LessonAbout;
  /** Fits after "Videos ...". */
  trait: string;
  n: number; nOther: number;
  /** Median result with the trait / without it. */
  ratio: number;
  /** How often a video with the trait beat one without it, 0-1. */
  wins: number;
  weak: boolean; refs: string[];
}

const STOP = new Set("this that with from your they them their have what when will just into only than then does here there every after before game roblox".split(" "));
function hourIn(ms: number, timeZone: string): number {
  const h = (tz: string) => Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(ms));
  try { return h(timeZone); } catch { return h("UTC"); }
}

/** null = unknown, so the video is left out of that comparison. */
const TRAITS: [LessonAbout, (p: StudyPost, tz: string) => string[] | null][] = [
  ["story", (p) => { const f = recipeOf(p).format; return f ? [`in the "${f}" format`] : null; }],
  ["hook", (p) => {
    const text = premiseOf(recipeOf(p)).toLowerCase();
    if (!text) return null;
    const words = new Set((text.match(/\p{L}{4,20}/gu) ?? []).filter((w) => !STOP.has(w)));
    return [...[...words].map((w) => `with "${w}" in the premise`), ...(text.includes("?") ? ["that ask a question in the premise"] : []), ...(/\d/.test(text) ? ["with a number in the premise"] : [])];
  }],
  ["length", (p) => { const s = p.durationS ?? recipeOf(p).lengthS; return s ? [s < 20.5 ? "up to 20 s long" : s < 30.5 ? "of 21 to 30 s" : "over 30 s long"] : null; }],
  ["opening", (p) => (p.openingSignals.length ? p.openingSignals.map((s) => `that open on "${s.replaceAll("_", " ")}"`) : null)],
  ["text", (p) => {
    const r = recipeOf(p);
    if (r.introS) return null; // its lines always start late
    const first = Math.min(...(r.lines ?? r.captions ?? []).map((l) => l.atS));
    return Number.isFinite(first) ? [first <= 3 ? "whose first line comes within 3 s" : "whose first line comes after 3 s"] : null;
  }],
  ["music", (p) => { const e = recipeOf(p).music?.energy; return e ? [`with ${e}-energy music`] : null; }],
  ["time", (p, tz) => {
    const h = hourIn(p.slotAt, tz);
    return [`posted ${h < 5 || h >= 22 ? "at night (22:00-5:00)" : h < 12 ? "in the morning (5:00-12:00)" : h < 17 ? "in the afternoon (12:00-17:00)" : "in the evening (17:00-22:00)"}`];
  }],
];

/** Counts videos, not posts: one video on three platforms is one try, not three. */
export function contrasts(rows: Row[], timezone: string): Contrast[] {
  const videos = [...byVideo(rows.filter((r) => r.score !== null)).values()].map((rs) => ({
    rs, score: median(rs.map((r) => r.score!)), viewScore: median(rs.map((r) => r.viewScore!)),
  }));
  const out: Contrast[] = [];
  for (const [about, traits] of TRAITS) {
    const known = videos.flatMap((v) => {
      const t = traits(v.rs[0]!.post, timezone);
      // Watched share always falls with length, so lengths are compared on views only.
      return t ? [{ has: new Set(t), value: about === "length" ? v.viewScore : v.score, rs: v.rs }] : [];
    });
    for (const trait of new Set(known.flatMap((k) => [...k.has]))) {
      const a = known.filter((k) => k.has.has(trait));
      const b = known.filter((k) => !k.has.has(trait));
      if (a.length < MIN_VIDEOS || b.length < MIN_VIDEOS) continue;
      const pairs = a.flatMap((x) => b.map((y): number => (x.value > y.value ? 1 : x.value === y.value ? 0.5 : 0)));
      out.push({
        about, trait, n: a.length, nOther: b.length,
        ratio: round(median(a.map((x) => x.value)) / median(b.map((x) => x.value))),
        wins: round(pairs.reduce((s, x) => s + x, 0) / pairs.length),
        weak: Math.min(a.length, b.length) < STRONG_SIDE,
        refs: [...a, ...b].flatMap((k) => k.rs.map((r) => r.ref)),
      });
    }
  }
  return out.sort((a, b) => Math.abs(b.wins - 0.5) - Math.abs(a.wins - 0.5) || b.wins - a.wins);
}

// ---------- lessons ----------
/** The most any lesson may claim. Under 10 videos there cannot be 5 on each side. */
export function confidenceCap(ev: Evidence[], weak = false): number {
  if (ev.length < MIN_VIDEOS) return 0;
  if (weak || ev.length < 2 * STRONG_SIDE || median(ev.map((e) => e.views)) < SOLID_VIEWS) return 0.45;
  return ev.length < 20 ? 0.7 : 0.85;
}

function evidence(rows: Row[], refs: string[]): Evidence[] {
  const want = new Set(refs);
  return [...byVideo(rows.filter((r) => want.has(r.ref)))].map(([videoId, rs]) => {
    const scores = rs.flatMap((r) => r.score ?? []);
    return { videoId, postIds: rs.map((r) => r.post.id), views: rs.reduce((n, r) => n + r.m.views, 0), score: scores.length ? round(median(scores)) : null };
  });
}

/** Lessons straight from the numbers, at most one per topic. Used when there is no AI. */
export function statsLessons(rows: Row[], found: Contrast[]): LessonWrite[] {
  const out: LessonWrite[] = [];
  for (const c of found) {
    const up = c.wins >= 0.75 && c.ratio >= 1.15;
    const down = c.wins <= 0.25 && c.ratio <= 0.87;
    if (!(up || down) || out.some((l) => l.about === c.about)) continue;
    const ev = evidence(rows, c.refs);
    const confidence = round(Math.min(confidenceCap(ev, c.weak), Math.max(c.wins, 1 - c.wins) - 0.3));
    out.push({
      id: null, about: c.about, source: "stats", evidence: ev, confidence,
      text: `Videos ${c.trait} ${confidence < 0.5 ? "may " : ""}do ${up ? "better" : "worse"} than the rest: ${c.ratio}x the ${c.about === "length" ? "views" : "usual result"} (${c.n} against ${c.nOther} videos). Make ${up ? "more" : "fewer"} of them.`,
    });
  }

  const curved = [...byVideo(rows.filter((r) => r.m.retention?.length)).values()];
  const best = [...groupBy(rows.flatMap((r) => r.drops.map((d) => ({ r, d }))), (x) => x.d.cause)].flatMap(([cause, xs]) => {
    const n = new Set(xs.map((x) => x.r.post.videoId)).size;
    // Something on screen most of the time is there at most drops by chance, so it must turn up clearly more often than that.
    const shareOfTime = curved.reduce((sum, [r]) => {
      const tl = timeline(r!.post.recipe);
      const starts = Math.max(1, Math.floor(lastS(r!.m.retention!)) - WINDOW_S);
      return sum + Array.from({ length: starts }, (_, t) => seen(tl, t, t + WINDOW_S)).filter((x) => x.cause === cause).length / starts;
    }, 0) / curved.length;
    const byChance = 1 - (1 - shareOfTime) ** 2; // two drops per video
    return n >= MIN_VIDEOS && n / curved.length >= Math.max(0.5, 1.5 * byChance) ? [{ cause, xs, n }] : [];
  }).sort((a, b) => b.n - a.n)[0];
  if (best) {
    const ev = evidence(rows, best.xs.map((x) => x.r.ref));
    const confidence = round(Math.min(confidenceCap(ev), best.n / curved.length));
    out.push({
      id: null, about: "pacing", source: "stats", evidence: ev, confidence,
      text: `Viewers ${confidence < 0.5 ? "may " : ""}leave during ${best.cause}: ${best.n} of ${curved.length} videos lost about ${Math.round(median(best.xs.map((x) => x.d.lostPct)))}% there within ${WINDOW_S} s. Make that part shorter or change it.`,
    });
  }
  return out;
}

/** What Claude sees: facts only. The 12 best and 12 worst posts; the comparisons cover all of them. */
export function digest(rows: Row[], found: Contrast[], timezone: string): object {
  const ranked = [...rows].sort((a, b) => (b.score ?? 1) - (a.score ?? 1));
  const shown = ranked.length <= 24 ? ranked : [...ranked.slice(0, 12), ...ranked.slice(-12)];
  const videos = [...byVideo(rows).keys()];
  return {
    postsStudied: rows.length,
    videosStudied: videos.length,
    posts: shown.map((r) => {
      const x = recipeOf(r.post);
      return {
        ref: r.ref, video: videos.indexOf(r.post.videoId) + 1, platform: r.post.platform, age: r.checkpoint, postedHour: hourIn(r.post.slotAt, timezone),
        score: r.score && round(r.score), views: r.m.views, watchedPct: r.watchedPct, estimate: r.estimate, leftBy3sPct: r.leftBy3sPct,
        finishedPct: r.m.completionPct, likes: r.m.likes, comments: r.m.comments, shares: r.m.shares, saves: r.m.saves, follows: r.m.followsGained,
        premise: premiseOf(x), format: x.format, story: x.story, lengthS: r.lengthS, music: x.music?.energy, opensOn: r.post.openingSignals,
        lines: timeline(x).lines.filter((l) => l.text && l.role !== "hook").map((l) => `${round(l.startS, 1)}s ${l.role}: ${l.text}`),
        drops: r.drops.map((d) => `lost ${d.lostPct}% at ${d.fromS}-${d.toS} s (${d.usualPct === null ? "no baseline yet" : `usual ${d.usualPct}%`}) during ${d.onScreen}`),
      };
    }),
    contrasts: found.slice(0, 15),
  };
}

/** Evidence is checked and confidence capped here, whatever the model said. */
export function applyStudy(rows: Row[], current: LessonRow[], out: StudyOutput): Change {
  const lessons = out.lessons.flatMap((l): LessonWrite[] => {
    const ev = evidence(rows, l.evidence);
    const cap = confidenceCap(ev);
    return cap ? [{ id: l.id, about: l.about, text: l.text.slice(0, 300), evidence: ev, confidence: Math.min(l.confidence, cap), source: "ai" }] : [];
  });
  return trim(current, lessons, out.retire);
}

/** Without AI only the computed lessons change; ones Claude wrote earlier stay until it studies them again. */
export function applyStats(current: LessonRow[], fresh: LessonWrite[]): Change {
  const mine = current.filter((l) => l.source === "stats");
  const lessons = fresh.map((l) => ({ ...l, id: mine.find((m) => m.about === l.about)?.id ?? null }));
  return trim(current, lessons, mine.filter((m) => !lessons.some((l) => l.id === m.id)).map((m) => m.id));
}

/** Keeps the list at MAX_LESSONS, the least certain go first. */
function trim(current: LessonRow[], lessons: LessonWrite[], retire: string[]): Change {
  const kept = current.filter((c) => !retire.includes(c.id) && !lessons.some((l) => l.id === c.id));
  const extra = new Set<LessonRow | LessonWrite>([...kept, ...lessons].sort((a, b) => b.confidence - a.confidence).slice(MAX_LESSONS));
  return { lessons: lessons.filter((l) => !extra.has(l)), retire: [...retire, ...[...extra].flatMap((l) => l.id ?? [])] };
}

// ---------- job ----------
export async function studyGames(d: LearnDeps): Promise<{ studied: number; withAi: number; failed: number }> {
  const res = { studied: 0, withAi: 0, failed: 0 };
  if (["batches", "all"].includes(await d.db.getKillSwitch())) return res;
  const now = d.now();
  const due = await d.db.gamesToStudy(now, GAMES_PER_RUN);
  if (!due.length) return res;
  const spent = d.study ? await d.db.studySpend([...new Set(due.map((g) => g.userId))], now - 30 * DAY) : new Map<string, number>();

  for (let i = 0; i < due.length; i += GAMES_PER_READ) {
    const games = due.slice(i, i + GAMES_PER_READ);
    const ids = games.map((g) => g.gameId);
    const [posts, lessons] = await Promise.all([d.db.listStudyPosts(ids, now - 90 * DAY), d.db.listLessons(ids)]);
    for (const g of games) {
      try {
        const rows = buildRows(posts.get(g.gameId) ?? []);
        const current = lessons.get(g.gameId) ?? [];
        const found = contrasts(rows, g.timezone);
        // Too few usable videos proves nothing, so the current list stays as it is.
        let change: Change = { lessons: [], retire: [] };
        if (byVideo(rows).size >= MIN_VIDEOS) change = (await askClaude(d, g, rows, found, current, spent)) ?? applyStats(current, statsLessons(rows, found));
        const drops = rows.filter((r) => r.m.retention?.length).map((r) => ({ id: r.post.id, drops: r.drops }));
        if (await d.db.saveStudy(g, now, change, drops)) res.studied++;
        if (change.lessons.some((l) => l.source === "ai")) res.withAi++;
      } catch (e) {
        res.failed++;
        d.logger.error("study failed", { gameId: g.gameId, error: e instanceof Error ? e.message : String(e) });
      }
    }
  }
  return res;
}

/** null = no key, over the user's cap, or the call failed. */
async function askClaude(d: LearnDeps, g: StudyGame, rows: Row[], found: Contrast[], current: LessonRow[], spent: Map<string, number>): Promise<Change | null> {
  const used = spent.get(g.userId) ?? 0;
  if (!d.study || used >= STUDY_USD_PER_USER_30D) return null;
  try {
    const { out, costUsd } = await d.study(g.userId, {
      game: g.name, digest: digest(rows, found, g.timezone), refs: rows.map((r) => r.ref),
      lessons: current.map(({ id, text, about, confidence, videos }) => ({ id, text, about, confidence, videos })),
    });
    spent.set(g.userId, used + costUsd);
    return applyStudy(rows, current, out);
  } catch (e) {
    d.logger.warn("study: AI failed, using the numbers alone", { gameId: g.gameId, error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}
