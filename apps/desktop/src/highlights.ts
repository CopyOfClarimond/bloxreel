// The highlight scan and the engine that plays a highlight. Pure logic with the Studio calls passed in, so vitest can run it.
import { HighlightCacheSchema, oddsText, resolveRecorded, StoryPlanSchema, type FilmedPlan, type Highlight, type HighlightCache, type HValue, type PlannedShot, type Step } from "@bloxreel/shared";

export type Mcp = (tool: string, args: Record<string, unknown>) => Promise<string>;
export type ScanIndex = { game: string; scripts: { path: string; cls: string }[]; remotes: string[]; hits: { path: string; line: number; text: string }[] };
export type ScanSource = { path: string; text: string };

/** Plain words, not patterns. Studio answers with at most 50 lines per search. */
export const SEARCHES = [
  "Odds", "Chance", "Rarity", "OneIn", "1 in ", "Legendary", "Secret", "Jackpot", "Cinematic", "Cutscene", "Boss", "Ultimate", "Explosion", "Transform", "Evolve", "Meteor", "Giant", "Grow", "ScaleTo", "Ragdoll", "Fling", "Launch", "Monster", "Chase", "Crash", "Collapse", "Dance", "Timer", "Price", "Upgrade", "Unlock", "Speed", "FireAllClients", "FireClient", "OnClientEvent", "Golden", "IsStudio",
] as const;
/** Libraries and tools: never a moment worth filming, and they eat the limits. */
const SKIP = /\b(_Index|node_modules|Packages|TestEZ|Freecam|Topbar|TopbarPlus|Icon|ProfileService|ProfileStore|DataStore2|Roact|React|Cmdr|Adonis|Admin\w*|Qa\w*|Satchel|PlayerModule|ChatScript|RbxCharacterSounds)\b/;
const MAX_SOURCE = 24_000, MAX_CONFIG = 40_000, MAX_TOTAL = 240_000; // about $0.60 of AI per scan

/** "Path: A.B | Line: 12 |  code" lines of script_grep. */
export const parseGrep = (text: string) => text.split("\n").flatMap((l) => {
  const m = /^Path: (.+?) \| Line: (\d+) \| ?(.*)$/.exec(l.replace(/\r$/, ""));
  return m && !SKIP.test(m[1]!) ? [{ path: m[1]!, line: Number(m[2]), text: m[3]!.trim().slice(0, 180) }] : [];
});
const parseTree = (text: string) => {
  try { return (JSON.parse(text) as { fullPath?: string; className?: string }[]).filter((n) => typeof n.fullPath === "string"); } catch { return []; }
};

export async function collectIndex(mcp: Mcp, game: string, step: (p: number) => void = () => {}): Promise<ScanIndex> {
  const tree = { datamodel_type: "Edit", max_depth: 10 };
  const scripts = parseTree(await mcp("search_game_tree", { ...tree, instance_type: "LuaSourceContainer", head_limit: 1000 })).filter((s) => !SKIP.test(s.fullPath!));
  const remotes = parseTree(await mcp("search_game_tree", { ...tree, instance_type: "BaseRemoteEvent", head_limit: 200 }));
  const bindables = parseTree(await mcp("search_game_tree", { ...tree, instance_type: "BindableEvent", head_limit: 60 }));
  const hits = new Map<string, ScanIndex["hits"][number]>();
  const found: ScanIndex["hits"][] = [];
  for (const [i, q] of SEARCHES.entries()) { found.push(parseGrep(await mcp("script_grep", { query: q }).catch(() => ""))); step((i + 1) / SEARCHES.length); }
  // One line of every word in turn: else the first words fill the list and the last ones never reach the AI.
  for (let n = 0; n < 50 && hits.size < 700; n++) for (const list of found) if (list[n]) hits.set(`${list[n]!.path}:${list[n]!.line}`, list[n]!);
  return {
    game, hits: [...hits.values()].slice(0, 700),
    scripts: scripts.slice(0, 800).map((s) => ({ path: s.fullPath!, cls: s.className ?? "Script" })),
    remotes: [...remotes, ...bindables].slice(0, 200).map((r) => `${r.fullPath} (${r.className})`),
  };
}

/** Changes when scripts are added, removed or an interesting line changes: then the game is read again. */
export function fingerprint(i: ScanIndex): string {
  let a = 0x811c9dc5, b = 5381;
  for (const c of JSON.stringify([i.scripts.map((s) => s.path).sort(), i.hits.map((h) => `${h.path}|${h.text}`).sort()])) {
    a = Math.imul(a ^ c.charCodeAt(0), 0x01000193) >>> 0;
    b = (Math.imul(b, 33) ^ c.charCodeAt(0)) >>> 0;
  }
  return `${i.scripts.length}-${a.toString(16)}${b.toString(16)}`;
}

/** The source with its line numbers. A very long script is cut to the parts around the lines that matched. */
export async function readSources(mcp: Mcp, paths: string[], index: ScanIndex): Promise<ScanSource[]> {
  const out: ScanSource[] = [];
  let total = 0;
  for (const path of paths) {
    if (total > MAX_TOTAL) break;
    let text = (await mcp("script_read", { target_file: path }).catch(() => "")).split("\n").filter((l) => !/^\s*\d+→\s*-- upvalues:/.test(l)).join("\n");
    if (!text.trim()) continue;
    // Prices, sizes and odds stand all over a config: keep it whole as far as the server takes it.
    if (/config|economy|balance|rarit|price/i.test(path)) text = text.slice(0, MAX_CONFIG);
    else if (text.length > MAX_SOURCE) {
      const lines = text.split("\n"), near = index.hits.filter((h) => h.path === path).map((h) => h.line);
      const keep = lines.filter((l, i) => { const n = Number(/^\s*(\d+)→/.exec(l)?.[1] ?? i); return n < 60 || near.some((x) => Math.abs(x - n) <= 45); });
      text = `(long script: only the parts around interesting lines)\n${keep.join("\n")}`.slice(0, MAX_SOURCE);
    }
    total += text.length;
    out.push({ path, text });
  }
  return out;
}

// ---- cache: one entry per game, on this computer ----
const memory = new Map<string, string>();
const store = { get: (k: string) => (typeof localStorage === "undefined" ? memory.get(k) ?? null : localStorage.getItem(k)), set: (k: string, v: string) => { if (typeof localStorage === "undefined") memory.set(k, v); else localStorage.setItem(k, v); } };
export function loadCache(gameId: string): HighlightCache | null {
  try {
    const p = HighlightCacheSchema.safeParse(JSON.parse(store.get(`highlights:${gameId}`) ?? ""));
    // Stories planned before the remake pool (2026-12-28) are planned again.
    return p.success ? { ...p.data, plans: p.data.plans.filter((x) => x.remake) } : null;
  } catch { return null; }
}
export const saveCache = (gameId: string, c: HighlightCache) => store.set(`highlights:${gameId}`, JSON.stringify(c));

/** The next video's star and the lower tiers that lead up to it. Never the same star twice until all were used. */
export function pickForVideo(c: HighlightCache): { star: Highlight; ladder: Highlight[] } | null {
  const live = c.highlights.filter((h) => h.note !== "broken");
  if (!live.length) return null;
  const count = (id: string) => c.used.filter((u) => u === id).length;
  const least = Math.min(...live.map((h) => count(h.id)));
  const star = live.find((h) => count(h.id) === least)!; // the scan puts the best first
  const lower = live.filter((h) => h.group === star.group && h.id !== star.id && h.oneIn && star.oneIn && h.oneIn < star.oneIn).sort((a, b) => a.oneIn! - b.oneIn!).slice(-2);
  return { star, ladder: [...lower, star] };
}

/** Stars for a group of g videos, planned before filming: one each, never the same star twice in a group (fewer than g when the game has fewer). */
export function pickStars(c: HighlightCache, g: number): { star: Highlight; ladder: Highlight[] }[] {
  const tmp = { ...c, used: [...c.used] };
  const out: { star: Highlight; ladder: Highlight[] }[] = [];
  while (out.length < g) {
    const p = pickForVideo(tmp);
    if (!p || out.some((x) => x.star.id === p.star.id)) break;
    out.push(p); tmp.used.push(p.star.id);
  }
  return out;
}

// ---- engine ----
export type Io = {
  /** One script step in Studio (Rust: trigger_run). Answers "ok", "error: ...", "at X Y" or a recorded value. */
  trigger: (step: unknown) => Promise<string>;
  press: (x: number, y: number) => Promise<void>;
  wait: (ms: number) => Promise<void>;
  /** The Director plays by itself for this long. */
  play: (seconds: number) => Promise<void>;
};
export class StepError extends Error {}

export async function runSteps(steps: Step[], io: Io, recorded: Map<string, HValue>): Promise<void> {
  for (const s of steps) {
    if (s.do === "wait") { await io.wait(s.seconds * 1000); continue; }
    if (s.do === "play") { await io.play(s.seconds); continue; }
    if (s.do === "await") {
      let got = "none";
      for (let t = 0; t < s.seconds * 1000 && got === "none"; t += 300) { await io.wait(300); got = await io.trigger({ do: "read", id: s.id }); }
      if (got === "none") throw new StepError(`the game never sent "${s.id}"`);
      recorded.set(s.id, JSON.parse(got) as HValue);
      continue;
    }
    let r: string;
    try {
      r = await io.trigger("args" in s ? { ...s, args: s.args.map((a) => resolveRecorded(a, recorded)) } : s);
    } catch (e) {
      throw new StepError(`${s.do}: ${e instanceof Error ? e.message : e}`); // a refused step costs the highlight, never the video
    }
    if (r.startsWith("error")) throw new StepError(`${s.do}: ${r}`);
    if (s.do === "press") {
      const at = /^at (-?\d+) (-?\d+)/.exec(r);
      if (!at) throw new StepError(`press: ${r}`);
      await io.press(Number(at[1]), Number(at[2]));
    }
  }
}

/** Leaves what the last shot left open (a station keeps its view for the next round), else the next shot films that. */
export async function leaveGameView(io: Io): Promise<void> {
  const open = async () => (await io.trigger({ do: "hold", seconds: 60 })) === "ok game view";
  if (!(await open())) return;
  for (const text of ["Leave", "Exit", "Close"]) {
    await runSteps([{ do: "press", text }], io, new Map()).catch((e) => { if (!(e instanceof StepError)) throw e; });
    await io.wait(800);
    if (!(await open())) return;
  }
  for (let n = 0; n < 5; n++) { await io.play(8); if (!(await open())) return; } // no way out yet: played to its end
}

/** Starts a station and waits for the game's own view; one more try, or he only walks around on camera. */
async function openGameView(start: Step[], io: Io, recorded: Map<string, HValue>): Promise<void> {
  for (let n = 0; n < 2; n++) {
    await runSteps(start, io, recorded);
    for (let k = 0; k < 6; k++) {
      if ((await io.trigger({ do: "hold", seconds: 60 })) === "ok game view") return;
      await io.wait(500);
    }
  }
  throw new StepError("the game's own view did not open");
}

export type Played = { highlight: Highlight; t0: number; t1: number; works: boolean; measured: string; bars: number; error?: string };
/** Did the game react? Either its own camera took over, or many new things appeared. */
export function worked(measured: string): boolean {
  const n = (k: string) => Number(new RegExp(`${k}=([\\d.]+)`).exec(measured)?.[1] ?? 0);
  return n("camera") >= 1.5 || n("added") >= 40;
}
/** Did a planned shot show what it was planned for? event: the Director saw something happen during it. */
export function shotWorked(expect: PlannedShot["expect"], measured: string, event: boolean): boolean {
  const n = (k: string) => Number(new RegExp(`${k}=([\\d.]+)`).exec(measured)?.[1] ?? 0);
  return expect === "none" || n("camera") >= 1 || (expect === "change" && (n("added") >= 5 || event));
}
/** A story needs 60% of its shots, at least 3, and the last one (the result). "bad" as soon as that cannot happen any more. */
export function storyState(filmed: boolean[], total: number): "open" | "good" | "bad" {
  if (filmed.filter(Boolean).length + total - filmed.length < Math.max(3, Math.ceil(total * 0.6))) return "bad";
  return filmed.length < total ? "open" : filmed[total - 1] ? "good" : "bad";
}
/** The good shots of stories that all missed something, as one: the fullest story leads. Null below 3 good shots. */
export function fromParts(parts: FilmedPlan[]): FilmedPlan | null {
  const good = (p: FilmedPlan) => p.shots.filter((x) => x.filmed), sorted = [...parts].sort((a, b) => good(b).length - good(a).length), lead = sorted[0];
  const shots = sorted.flatMap(good);
  if (!lead || shots.length < 3) return null;
  const facts = Array.from({ length: 6 }, (_, i) => sorted.map((p) => p.facts[i])).flat().filter((f): f is string => !!f);
  return { ...lead, facts: [...new Set(facts)].slice(0, 6), shots: [...shots.slice(0, 5), ...lead.shots.filter((x) => !x.filmed).slice(0, 1)] };
}
/** Plays one highlight and measures it. now() is the Director's clock. */
export async function playHighlight(h: Highlight, io: Io, recorded: Map<string, HValue>, now: () => number, judge: (measured: string, t0: number, t1: number) => boolean = worked): Promise<Played> {
  const t = { start: now(), measured: "" };
  // steps that wait or play longer than h.seconds say must not be cut off
  const len = Math.min(50, Math.max(h.seconds, h.steps.reduce((n, s) => n + (s.do === "play" || s.do === "wait" ? s.seconds : 0), 0)));
  try {
    await io.trigger({ do: "hold", seconds: Math.min(60, len + 8) });
    await io.trigger({ do: "watch", seconds: Math.min(60, len + 8) });
    t.start = now();
    const plays = h.steps.findIndex((s) => s.do === "play");
    const opens = plays > 0 && "expect" in h && h.expect === "camera";
    if (opens) await openGameView(h.steps.slice(0, plays), io, recorded);
    await runSteps(opens ? h.steps.slice(plays) : h.steps, io, recorded);
    // a play ends by itself when the game closes its view
    const acted = now();
    await io.wait(plays >= 0 ? 1400 : Math.max(1, len + 1.4 - (now() - t.start)) * 1000);
    const end = now();
    t.measured = await io.trigger({ do: "report" });
    await runSteps(h.cleanup, io, recorded).catch(() => {});
    const bars = Math.min(0.2, Number(/bars=([\d.]+)/.exec(t.measured)?.[1] ?? 0));
    const t1 = plays >= 0 ? acted : Math.min(end, t.start + len);
    return { highlight: h, t0: t.start, t1, works: judge(t.measured, t.start, t1), measured: t.measured, bars };
  } catch (e) {
    if (!(e instanceof StepError)) throw e;
    return { highlight: h, t0: t.start, t1: now(), works: false, measured: t.measured, bars: 0, error: e.message };
  }
}

/** The text a clip of this moment carries to the writer (and to the edit without AI). RARE only with real odds: a funny moment is not a rare one. */
export const spanLabel = (h: Highlight) => (h.oneIn ? `RARE ${oddsText(h.oneIn)}: ${h.gameName || h.title}` : `PLANNED ${h.title}: ${h.whatTheViewerSees}`).replace(/;/g, ",").slice(0, 110);
export const normalLabel = (h: Highlight) => `NORMAL ${(h.normal || "the ordinary version").replace(/;/g, ",")}`.slice(0, 90);

// ---- the scan: once per game version ----
export type ScanApi = (body: Record<string, unknown>) => Promise<unknown>;
export const SCAN_OFF_KEY = "bloxreel.scanOff";
export const scanAllowed = () => store.get(SCAN_OFF_KEY) !== "1";
export const setScanAllowed = (on: boolean) => store.set(SCAN_OFF_KEY, on ? "0" : "1");

/** Reads the open place and asks the server for its highlights. Null when there is no AI or nothing was found: the video is then made without one. */
export async function scanGame(a: { mcp: Mcp; api: ScanApi; gameId: string; game: string; free?: boolean; onProgress?: (p: number) => void }): Promise<HighlightCache | null> {
  const up = a.onProgress ?? (() => {});
  const index = await collectIndex(a.mcp, a.game.slice(0, 100), (p) => up(p * 0.2));
  if (!index.scripts.length) return null;
  const print = fingerprint(index), old = loadCache(a.gameId);
  const same = old?.fingerprint === print || (a.free && old?.fingerprint === `free:${print}`) ? old : null;
  // Without the script list there is nothing to plan stories from: such a cache is asked about again.
  if (same?.scripts.length) return same;
  const pick = (await a.api({ step: "pick", gameId: a.gameId, index })) as { scripts?: string[]; searches?: string[]; highlights?: unknown[] } | null;
  const keep = (list: unknown[], read: string[], fingerprint = print) => {
    const c = HighlightCacheSchema.parse({ fingerprint, highlights: list, used: old?.used ?? [], told: old?.told ?? [], scripts: read.filter((p) => p.length <= 300).slice(0, 30) });
    saveCache(a.gameId, c); up(1); return c;
  };
  if (pick?.highlights) { // scanned lately: the server still has the answer
    // For the same game version what this PC learned (broken, repaired steps) stays.
    if (same && !pick.scripts?.length) return same;
    return keep(same?.highlights ?? pick.highlights, pick.scripts ?? []);
  }
  if (!pick?.scripts?.length) return null;
  // Free videos: the stories come from the scripts, the search for rare moments (about $0.50) waits for a paid video.
  if (a.free) return keep([], pick.scripts, `free:${print}`);
  up(0.35);
  const extra: ScanIndex["hits"] = [];
  // script_grep reads the query as a Luau pattern: escape it, or "Roll(" errors and is swallowed.
  for (const q of pick.searches ?? []) extra.push(...parseGrep(await a.mcp("script_grep", { query: q.replace(/[^\w\s]/g, "%$&") }).catch(() => "")));
  // A searched word often shows the one script the list missed.
  const more = [...new Set(extra.map((h) => h.path))].filter((p) => !pick.scripts!.includes(p)).slice(0, 5);
  const full = { ...index, hits: [...new Map([...index.hits, ...extra].map((h) => [`${h.path}:${h.line}`, h])).values()] };
  const sources = await readSources(a.mcp, [...pick.scripts, ...more], full);
  up(0.5);
  const found = (await a.api({ step: "highlights", gameId: a.gameId, index: { ...full, hits: [], scripts: [] }, sources })) as { highlights?: unknown[] } | null;
  const read = sources.map((s) => s.path);
  // A failed look keeps the scripts for stories, without a fingerprint: the next run asks again.
  if (!found?.highlights) return keep(same?.highlights ?? [], read, "");
  return keep(found.highlights, read);
}

/** Fills the cache with stories to film until it has `need`. Unused ones stay for the next batch. */
export async function planStories(a: { mcp: Mcp; api: ScanApi; gameId: string; game: string; need: number }): Promise<void> {
  const c = loadCache(a.gameId);
  if (!c?.scripts.length || c.plans.length >= a.need) return;
  const index = await collectIndex(a.mcp, a.game.slice(0, 100));
  const sources = await readSources(a.mcp, c.scripts, index);
  // The two spare stories are not worth another paid call.
  for (let n = 0; n < 3 && c.plans.length < (n ? a.need - 2 : a.need); n++) {
    const r = (await a.api({
      step: "plan", gameId: a.gameId, index: { ...index, hits: [], scripts: [] }, sources, highlights: c.highlights.filter((h) => h.note !== "broken"),
      count: Math.min(6, a.need - c.plans.length), avoid: [...c.told, ...c.plans.map((p) => p.premise)],
    })) as { plans?: unknown[] } | null;
    const fresh = (r?.plans ?? []).flatMap((p) => { const x = StoryPlanSchema.safeParse(p); return x.success ? [x.data] : []; });
    if (!fresh.length) return;
    c.plans = [...c.plans, ...fresh].slice(0, 12);
    saveCache(a.gameId, c);
  }
}

/** One repair try: the error, what was measured and the source behind it go back to the server. */
export async function repair(a: { mcp: Mcp; api: ScanApi; gameId: string }, p: Played, errors: string[]): Promise<Highlight | null> {
  const sources = await readSources(a.mcp, [p.highlight.evidence.script], { game: "", scripts: [], remotes: [], hits: [{ path: p.highlight.evidence.script, line: p.highlight.evidence.line, text: "" }] });
  const r = (await a.api({ step: "repair", gameId: a.gameId, highlight: p.highlight, measured: p.error ? `${p.error}. ${p.measured}` : p.measured || "nothing", errors: errors.slice(0, 10).map((e) => e.slice(0, 300)), sources, stills: [] })) as { highlight?: unknown } | null;
  const h = HighlightCacheSchema.shape.highlights.element.safeParse(r?.highlight);
  return h.success ? h.data : null;
}
export const consoleErrors = (text: string) => text.split("\n").filter((l) => /:\d+: |unavailable|attempt to|invalid argument|is not a valid member/i.test(l) && !l.includes("[BLOXREEL]")).map((l) => l.trim()).slice(-10);
