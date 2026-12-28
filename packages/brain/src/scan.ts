import { CAMERA_HINTS, DENY, HighlightSchema, type Highlight } from "@bloxreel/shared";
import { z } from "zod";
import { call, DIRECTOR_MODEL, obj, str, strArr, WRITER_MODEL } from "./call";
import { HIGHLIGHTS_SYSTEM, PICK_SYSTEM, REPAIR_SYSTEM, SEE_SYSTEM } from "./prompts/scan";
import type { BrainConfig } from "./types";

// Reads a game's code to find its best moments. Runs once per game version, so it gets the strong model.

/** Everything the desktop collected. Source code is untrusted data: it only ever goes into the user turn, between markers. */
export type ScanIndex = {
  game: string;
  scripts: { path: string; cls: string }[];
  remotes: string[];
  hits: { path: string; line: number; text: string }[];
};
export type ScanSource = { path: string; text: string };
export const SCAN_LIMITS = { scripts: 800, remotes: 200, hits: 700, hitChars: 180, picks: 25, sources: 30, sourceChars: 40_000, totalChars: 240_000, stills: 3 } as const;

const num = { type: "number" };
// Steps travel as JSON text: their argument values are free-form, which a strict output schema cannot describe. HighlightSchema checks them.
export const HIGHLIGHT_JSON = obj({
  id: str, title: str, gameName: str, whyExciting: str, oneIn: num,
  evidence: obj({ script: str, line: { type: "integer" }, quote: str }),
  whatTheViewerSees: str, seconds: num, camera: { type: "string", enum: [...CAMERA_HINTS] }, group: str, normal: str,
  setupJson: str, stepsJson: str, cleanupJson: str,
});
const steps = (text: unknown): unknown => {
  if (Array.isArray(text)) return text;
  try { return JSON.parse(String(text || "[]")); } catch { return "not valid JSON"; }
};

const slug = (s: unknown, fallback: string) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || fallback;
/** One raw answer -> a checked highlight, or the reason it was refused. */
export function readHighlight(raw: unknown): { ok: Highlight } | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "not a highlight" };
  const h = raw as Record<string, unknown>;
  const clip = (k: string, n: number) => (typeof h[k] === "string" ? (h[k] as string).slice(0, n) : h[k]);
  const ev = (h.evidence ?? {}) as Record<string, unknown>;
  const p = HighlightSchema.safeParse({
    ...h, setup: steps(h.setupJson ?? h.setup), steps: steps(h.stepsJson ?? h.steps), cleanup: steps(h.cleanupJson ?? h.cleanup),
    oneIn: Number(h.oneIn) > 1 ? Number(h.oneIn) : null, id: slug(h.id, "highlight"), group: slug(h.group, slug(h.id, "highlight")), title: clip("title", 60), gameName: clip("gameName", 40) ?? "",
    whyExciting: clip("whyExciting", 300), whatTheViewerSees: clip("whatTheViewerSees", 300), normal: clip("normal", 200) ?? "",
    evidence: { ...ev, quote: String(ev.quote ?? "").slice(0, 240) }, seconds: Math.min(50, Math.max(1, Number(h.seconds) || 8)),
  });
  if (!p.success) return { error: p.error.issues.slice(0, 4).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  if (DENY.test(`${p.data.title} ${p.data.gameName}`)) return { error: "about something we never touch" };
  return { ok: p.data };
}

/** Breaks up every run of three brackets, so no text can build a marker, not even "GAMGAME>>>E>>>". Quotes are compared without spaces, so code still matches. */
export const unmark = (text: string) => text.replace(/<(?=<<)/g, "< ").replace(/>(?=>>)/g, "> ");
export const wrap = (text: string) => `<<<GAME\n${unmark(text)}\nGAME>>>`;
export const indexText = (i: ScanIndex) => [
  `Game: ${i.game}`,
  `Remotes:\n${i.remotes.slice(0, SCAN_LIMITS.remotes).join("\n")}`,
  `Scripts:\n${i.scripts.slice(0, SCAN_LIMITS.scripts).map((s) => `${s.path} (${s.cls})`).join("\n")}`,
  `Lines that matched:\n${i.hits.slice(0, SCAN_LIMITS.hits).map((h) => `${h.path}:${h.line}: ${h.text.slice(0, SCAN_LIMITS.hitChars)}`).join("\n")}`,
].join("\n\n");
export const sourcesText = (sources: ScanSource[]) => {
  let left: number = SCAN_LIMITS.totalChars;
  return sources.slice(0, SCAN_LIMITS.sources).flatMap((s) => {
    const text = s.text.slice(0, Math.min(SCAN_LIMITS.sourceChars, left));
    left -= text.length;
    return text ? [`--- ${s.path}\n${text}`] : [];
  }).join("\n\n");
};

export const IDEAS_JSON = { type: "array", items: obj({ idea: str, part: str }) };
export const IDEAS = z.array(z.object({ idea: z.string(), part: z.string() })).default([]);
export const logIdeas = (cfg: BrainConfig, ideas: { idea: string }[]) => { if (ideas.length) cfg.log?.(`ideas: ${ideas.map((i) => i.idea.slice(0, 120)).join(" | ")}`); };

/** Step 1: which scripts are worth reading. Only paths that exist are returned. */
export async function pickScripts(cfg: BrainConfig, index: ScanIndex): Promise<{ scripts: string[]; searches: string[] }> {
  const known = new Set(index.scripts.map((s) => s.path));
  const out = await call(cfg, {
    name: "scanPick", system: PICK_SYSTEM, model: WRITER_MODEL,
    content: `${wrap(indexText(index))}\n\nList the ideas, then pick the scripts to read.`,
    jsonSchema: obj({ ideas: IDEAS_JSON, scripts: strArr, searches: strArr }), schema: z.object({ ideas: IDEAS, scripts: z.array(z.string()), searches: z.array(z.string()) }), maxTokens: 6000, effort: "medium", timeoutMs: 120_000,
  });
  logIdeas(cfg, out.ideas);
  return {
    scripts: [...new Set(out.scripts)].filter((p) => known.has(p)).slice(0, SCAN_LIMITS.picks),
    searches: [...new Set(out.searches.map((s) => s.trim()).filter((s) => s.length >= 3 && s.length <= 60))].slice(0, 10),
  };
}

/** Step 2: the highlights, best first. An answer that breaks the step rules goes back once with the reasons. */
export async function findHighlights(cfg: BrainConfig, index: ScanIndex, sources: ScanSource[]): Promise<Highlight[]> {
  const jsonSchema = obj({ highlights: { type: "array", items: HIGHLIGHT_JSON } });
  const schema = z.object({ highlights: z.array(z.unknown()) });
  const content = [{ type: "text", text: wrap(`${indexText({ ...index, hits: [], scripts: [] })}\n\n${sourcesText(sources)}`) }, { type: "text", text: "Find the highlights. setupJson, stepsJson and cleanupJson are JSON text: an array of steps each. oneIn is 0 when the code states no odds." }];
  const messages: { role: "user" | "assistant"; content: unknown }[] = [{ role: "user", content }];
  let good: Highlight[] = [];
  // The route that waits for this stops at 300 s; reading 100,000 tokens of code takes most of it.
  const deadline = Date.now() + 270_000;
  for (const last of [false, true]) {
    if (last && deadline - Date.now() < 60_000) break;
    const out = await call(cfg, { name: "scanHighlights", system: HIGHLIGHTS_SYSTEM, model: WRITER_MODEL, messages, jsonSchema, schema, maxTokens: 20_000, effort: "high", timeoutMs: deadline - Date.now() });
    const read = out.highlights.slice(0, 8).map(readHighlight);
    good = read.flatMap((r) => ("ok" in r ? [r.ok] : []));
    const bad = read.flatMap((r, i) => ("error" in r ? [`highlight ${i + 1}: ${r.error}`] : []));
    if (!bad.length || last) break;
    messages.push({ role: "assistant", content: JSON.stringify(out) }, { role: "user", content: `These were refused by the step rules:\n- ${bad.join("\n- ")}\nFix them or leave them out, and return the whole list again.` });
  }
  const seen = new Set<string>();
  return good.filter((h) => !seen.has(h.id) && seen.add(h.id));
}

export type SeeInput = { what: string; result: string; stills: string[] };
/** Can a viewer see the finished thing, and in which still (1 = the first, 0 = none)? Asked while Studio still runs, so it can be filmed again. */
export async function seeShot(cfg: BrainConfig, a: SeeInput): Promise<{ shown: boolean; best: number; why: string }> {
  const out = await call(cfg, {
    name: "scanSee", system: SEE_SYSTEM, model: DIRECTOR_MODEL,
    content: [
      { type: "text", text: wrap(`Planned picture: ${a.what}`) },
      { type: "text", text: wrap(`Result of the story: ${a.result}`) },
      ...a.stills.slice(0, 8).map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } })),
    ],
    jsonSchema: obj({ shown: { type: "boolean" }, best: { type: "integer" }, why: str }), schema: z.object({ shown: z.boolean(), best: z.number().int(), why: z.string() }), maxTokens: 2000, effort: "low", timeoutMs: 75_000,
  });
  return { shown: out.shown, best: out.shown ? Math.min(a.stills.length, Math.max(1, out.best)) : 0, why: out.why.slice(0, 200) };
}

export type RepairInput = { highlight: Highlight; measured: string; errors: string[]; sources: ScanSource[]; stills: string[] };
/** Step 3: did it really play? If not, one corrected version. */
export async function repairHighlight(cfg: BrainConfig, a: RepairInput): Promise<{ works: boolean; reason: string; highlight: Highlight }> {
  const out = await call(cfg, {
    name: "scanRepair", system: REPAIR_SYSTEM, model: WRITER_MODEL,
    content: [
      { type: "text", text: `${wrap(`Highlight:\n${JSON.stringify(a.highlight)}\n\nMeasured: ${a.measured}\n\nConsole errors:\n${a.errors.slice(0, 10).map((e) => e.slice(0, 300)).join("\n") || "none"}\n\n${sourcesText(a.sources.slice(0, 8))}`)}\n\nStills, in order:` },
      ...a.stills.slice(0, SCAN_LIMITS.stills).map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } })),
      { type: "text", text: "Did it play? Return the highlight, corrected if needed. setupJson, stepsJson and cleanupJson are JSON text: an array of steps each." },
    ],
    jsonSchema: obj({ works: { type: "boolean" }, reason: str, highlight: HIGHLIGHT_JSON }),
    schema: z.object({ works: z.boolean(), reason: z.string(), highlight: z.unknown() }), maxTokens: 12_000, effort: "medium", timeoutMs: 150_000,
  });
  const fixed = readHighlight(out.highlight);
  // Title, odds and evidence come from the scan: a repair may only change how it is started.
  const merged = "ok" in fixed ? { ...a.highlight, setup: fixed.ok.setup, steps: fixed.ok.steps, cleanup: fixed.ok.cleanup } : a.highlight;
  return { works: out.works, reason: out.reason.slice(0, 300), highlight: merged };
}
