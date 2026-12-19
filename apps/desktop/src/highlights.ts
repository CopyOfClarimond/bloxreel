// The highlight scan and the engine that plays a highlight. Pure logic with the Studio calls passed in, so vitest can run it.
import { HighlightCacheSchema, oddsText, resolveRecorded, type Highlight, type HighlightCache, type HValue, type Step } from "@bloxreel/shared";

export type Mcp = (tool: string, args: Record<string, unknown>) => Promise<string>;
export type ScanIndex = { game: string; scripts: { path: string; cls: string }[]; remotes: string[]; hits: { path: string; line: number; text: string }[] };
export type ScanSource = { path: string; text: string };

/** Plain words, not patterns. Studio answers with at most 50 lines per search. */
export const SEARCHES = [
  "Odds", "Chance", "Rarity", "Rarest", "OneIn", "1 in ", "Legendary", "Mythic", "Secret", "Jackpot", "Cinematic", "Cutscene", "Boss", "Ultimate",
  "Explosion", "Transform", "Evolve", "Awaken", "Meteor", "FireAllClients", "FireClient", "OnClientEvent", "RollOdds", "Shiny", "Golden",
] as const;
/** Libraries and tools: never a moment worth filming, and they eat the limits. */
const SKIP = /\b(_Index|node_modules|Packages|TestEZ|Freecam|Topbar|TopbarPlus|Icon|ProfileService|ProfileStore|DataStore2|Roact|React|Cmdr|Adonis|Admin\w*|Qa\w*|Satchel|PlayerModule|ChatScript|RbxCharacterSounds)\b/;
const MAX_SOURCE = 24_000, MAX_TOTAL = 240_000; // about $0.60 of AI per scan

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
  for (const [i, q] of SEARCHES.entries()) {
    for (const h of parseGrep(await mcp("script_grep", { query: q }).catch(() => ""))) hits.set(`${h.path}:${h.line}`, h);
    step((i + 1) / SEARCHES.length);
  }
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
    if (text.length > MAX_SOURCE) {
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
  try { const p = HighlightCacheSchema.safeParse(JSON.parse(store.get(`highlights:${gameId}`) ?? "")); return p.success ? p.data : null; } catch { return null; }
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
};
export class StepError extends Error {}

export async function runSteps(steps: Step[], io: Io, recorded: Map<string, HValue>): Promise<void> {
  for (const s of steps) {
    if (s.do === "wait") { await io.wait(s.seconds * 1000); continue; }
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

export type Played = { highlight: Highlight; t0: number; t1: number; works: boolean; measured: string; bars: number; error?: string };
/** Did the game react? Either its own camera took over, or many new things appeared. */
export function worked(measured: string): boolean {
  const n = (k: string) => Number(new RegExp(`${k}=([\\d.]+)`).exec(measured)?.[1] ?? 0);
  return n("camera") >= 1.5 || n("added") >= 40;
}
/** Plays one highlight and measures it. now() is the Director's clock. */
export async function playHighlight(h: Highlight, io: Io, recorded: Map<string, HValue>, now: () => number): Promise<Played> {
  const t = { start: now(), measured: "" };
  try {
    await io.trigger({ do: "hold", seconds: Math.min(60, h.seconds + 8) });
    await io.trigger({ do: "watch", seconds: Math.min(40, h.seconds + 1) });
    t.start = now();
    await runSteps(h.steps, io, recorded);
    await io.wait(Math.max(1, h.seconds + 1.4 - (now() - t.start)) * 1000);
    const end = now();
    t.measured = await io.trigger({ do: "report" });
    await runSteps(h.cleanup, io, recorded).catch(() => {});
    const bars = Math.min(0.2, Number(/bars=([\d.]+)/.exec(t.measured)?.[1] ?? 0));
    return { highlight: h, t0: t.start, t1: Math.min(end, t.start + h.seconds), works: worked(t.measured), measured: t.measured, bars };
  } catch (e) {
    if (!(e instanceof StepError)) throw e;
    return { highlight: h, t0: t.start, t1: now(), works: false, measured: t.measured, bars: 0, error: e.message };
  }
}

/** The text a clip of this highlight carries to the writer (and to the edit without AI). */
export const spanLabel = (h: Highlight) => `RARE ${[oddsText(h.oneIn), h.gameName || h.title].filter(Boolean).join(": ")}`.replace(/;/g, ",").slice(0, 90);
export const normalLabel = (h: Highlight) => `NORMAL ${(h.normal || "the ordinary version").replace(/;/g, ",")}`.slice(0, 90);

// ---- the scan: once per game version ----
export type ScanApi = (body: Record<string, unknown>) => Promise<unknown>;
export const SCAN_OFF_KEY = "bloxreel.scanOff";
export const scanAllowed = () => store.get(SCAN_OFF_KEY) !== "1";
export const setScanAllowed = (on: boolean) => store.set(SCAN_OFF_KEY, on ? "0" : "1");

/** Reads the open place and asks the server for its highlights. Null when there is no AI or nothing was found: the video is then made without one. */
export async function scanGame(a: { mcp: Mcp; api: ScanApi; gameId: string; game: string; onProgress?: (p: number) => void }): Promise<HighlightCache | null> {
  const up = a.onProgress ?? (() => {});
  const index = await collectIndex(a.mcp, a.game.slice(0, 100), (p) => up(p * 0.2));
  if (!index.scripts.length) return null;
  const print = fingerprint(index), old = loadCache(a.gameId);
  if (old?.fingerprint === print) return old;
  const pick = (await a.api({ step: "pick", gameId: a.gameId, index })) as { scripts?: string[]; searches?: string[]; highlights?: unknown[] } | null;
  const keep = (list: unknown[]) => { const c = HighlightCacheSchema.parse({ fingerprint: print, highlights: list, used: old?.used ?? [] }); saveCache(a.gameId, c); up(1); return c; };
  if (pick?.highlights) return keep(pick.highlights); // scanned lately: the server still has the answer
  if (!pick?.scripts?.length) return null;
  up(0.35);
  const extra: ScanIndex["hits"] = [];
  for (const q of pick.searches ?? []) extra.push(...parseGrep(await a.mcp("script_grep", { query: q }).catch(() => "")));
  // A searched word often shows the one script the list missed.
  const more = [...new Set(extra.map((h) => h.path))].filter((p) => !pick.scripts!.includes(p)).slice(0, 5);
  const full = { ...index, hits: [...new Map([...index.hits, ...extra].map((h) => [`${h.path}:${h.line}`, h])).values()] };
  const sources = await readSources(a.mcp, [...pick.scripts, ...more], full);
  up(0.5);
  const found = (await a.api({ step: "highlights", gameId: a.gameId, index: { ...full, hits: [], scripts: [] }, sources })) as { highlights?: unknown[] } | null;
  if (!found) return null;
  return keep(found.highlights ?? []);
}

/** One repair try: the error, what was measured and the source behind it go back to the server. */
export async function repair(a: { mcp: Mcp; api: ScanApi; gameId: string }, p: Played, errors: string[]): Promise<Highlight | null> {
  const sources = await readSources(a.mcp, [p.highlight.evidence.script], { game: "", scripts: [], remotes: [], hits: [{ path: p.highlight.evidence.script, line: p.highlight.evidence.line, text: "" }] });
  const r = (await a.api({ step: "repair", gameId: a.gameId, highlight: p.highlight, measured: p.error ? `${p.error}. ${p.measured}` : p.measured || "nothing", errors: errors.slice(0, 10).map((e) => e.slice(0, 300)), sources, stills: [] })) as { highlight?: unknown } | null;
  const h = HighlightCacheSchema.shape.highlights.element.safeParse(r?.highlight);
  return h.success ? h.data : null;
}
export const consoleErrors = (text: string) => text.split("\n").filter((l) => /:\d+: |unavailable|attempt to|invalid argument|is not a valid member/i.test(l) && !l.includes("[BLOXREEL]")).map((l) => l.trim()).slice(-10);
