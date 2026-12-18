import { LINE_MAX, PREMISE_MAX, parseRecipe, readS, shownS, type Recipe, type SfxId, type Shot } from "@bloxreel/shared";
import { parseNote } from "@bloxreel/brain";
import type { MomentRow } from "./recipe";

// The edit without AI for a rare moment found in the game's code: the ordinary version, the rarer ones, then the rarest.
// We started these moments on purpose, so no text here may hint at luck, tries or chance: only what it is and how rare.

type Part = { id: string; base: number; len: number; cuts: number[] };
type Tier = { odds: string; oneIn: number; name: string; parts: Part[] };
const RARE = /^RARE (?:1 in ([\d,]+)(?:: )?)?(.*?)(?: \(part (\d+) of \d+\))?$/;

export function rareTiers(moments: MomentRow[]): { tiers: Tier[]; normal: Part[] } {
  const tiers: Tier[] = [], normal: Part[] = [];
  for (const m of moments) {
    const notes = parseNote(m.note ?? undefined), len = m.end_s - m.start_s;
    const part: Part = { id: m.id, base: m.start_s, len, cuts: notes.filter((n) => n.text.startsWith("cam ") && n.t > 0.3).map((n) => n.t) };
    const head = notes[0]?.text ?? "";
    if (head.startsWith("NORMAL ")) normal.push(part);
    const r = RARE.exec(head);
    if (!r) continue;
    const oneIn = r[1] ? Number(r[1].replace(/,/g, "")) : 0, name = r[2]!.trim();
    const t = tiers.find((x) => x.oneIn === oneIn && x.name === name);
    if (t) t.parts.push(part); else tiers.push({ odds: r[1] ? `1 in ${r[1]}` : "", oneIn, name, parts: [part] });
  }
  return { tiers, normal };
}

/** n windows of `each` seconds, spread over [from, to] of a tier (0-1), never across a cut of the recording. */
function windows(t: Part[], from: number, to: number, n: number, each: number): Shot[] {
  const total = t.reduce((s, p) => s + p.len, 0), out: Shot[] = [];
  for (let i = 0; i < n; i++) {
    let at = total * (from + ((to - from) * (i + 0.5)) / n) - each / 2;
    at = Math.min(Math.max(0, at), Math.max(0, total - each));
    let k = 0;
    while (k < t.length - 1 && at >= t[k]!.len - 0.4) at -= t[k++]!.len;
    const p = t[k]!;
    at = Math.max(0, at);
    const cut = p.cuts.find((c) => c > at - 0.05 && c < at + each);
    if (cut !== undefined) at = cut - at > each * 0.6 ? Math.max(0, cut - each - 0.05) : cut + 0.08;
    const end = Math.min(p.len, at + each);
    if (end - at >= 0.45) out.push({ clipId: p.id, startS: p.base + at, endS: p.base + end, speed: 1, frame: "fill", focus: { x: 0.5, y: 0.5, zoom: 1.08 } });
  }
  return out;
}

export function rareRecipe(moments: MomentRow[], gameName: string, videoType: Recipe["videoType"], recent: string[], pick: <T>(l: readonly T[]) => T): Recipe | null {
  const { tiers, normal } = rareTiers(moments);
  const star = tiers.at(-1);
  if (!star) return null;
  const lower = tiers.slice(0, -1).slice(-2), odds = star.odds;
  const named = star.name && star.name.length <= 22 ? star.name : "";
  const said = new Set(recent.map((r) => r.trim().toLowerCase()));
  const hooks = (odds
    ? [`This is ${odds}`, `Normal vs ${odds}`, ...(named ? [`${named}: ${odds}`] : []), `${odds}. In this game.`, `What ${odds} looks like`]
    : [star.name, `${gameName} has this?`, "This is really in the game"]).filter((h) => h.length > 3 && h.length <= PREMISE_MAX);
  const fresh = hooks.filter((h) => !said.has(h.toLowerCase()));
  const hook = pick(fresh.length ? fresh : hooks);

  const shots: Shot[] = [], lines: Recipe["lines"] = [], sfx: Recipe["sfx"] = [];
  const now = () => shots.reduce((n, s) => n + shownS(s), 0);
  const say = (text: string, role: Recipe["lines"][number]["role"], until: number, proof: string) => {
    const at = now() + 0.05;
    if (text.length <= LINE_MAX) lines.push({ text, atS: at, durS: Math.max(readS(text), Math.min(until, 3)), role, evidence: [proof] });
  };
  const hit = (id: SfxId, after = 0.03) => sfx.push({ atS: now() + after, id });

  // A taste of the rarest one under the hook, never its end.
  hit("hit");
  shots.push(...windows(star.parts, 0.3, 0.5, 2, 0.95));
  if (normal.length) {
    hit("bonk");
    say(pick(["The normal one:", "Usually you get this:", "Normal:"]), "goal", 2, "ordinary version");
    shots.push(...windows(normal, 0.1, 0.9, 2, 1.1));
  }
  for (const t of lower) {
    hit("hit");
    say(`${t.odds || t.name}:`, "attempt", 1.6, `${t.odds} in the game's code`);
    shots.push(...windows(t.parts, 0.35, 0.95, 4, 0.9));
  }
  sfx.push({ atS: Math.max(0, now() - 1.1), id: "riser" });
  const payoffAt = now();
  hit("boom");
  say(odds ? `${odds}:` : pick(["And then this:", "Until this:"]), "turn", 1.8, odds ? `${odds} in the game's code` : star.name);
  // The rarest gets the most room, in order, so its own story can be followed.
  const need = star.parts.reduce((n, p) => n + p.len, 0);
  shots.push(...windows(star.parts, 0.08, 0.86, need > 16 ? 6 : 4, 1.35));
  const last = windows(star.parts, 0.88, 0.99, 1, 2.1);
  const before = now();
  hit("hit");
  say(pick(["Yes, this is in the game.", "Somebody coded all of this.", ...(named && odds ? [`It is called ${named}.`] : []), "Back to the normal ones."].filter((x) => x.length <= 34)), "result", 2, star.name || odds);
  shots.push(...(last.length ? last : windows(star.parts, 0.5, 0.7, 1, 1.9)));
  const end = shots.at(-1)!, read = readS(lines.at(-1)!.text) + 0.2, have = now() - before;
  if (have < read) end.freezeEndS = Math.min(1, read - have);

  const total = now();
  const sorted = lines.map((l, i) => ({ ...l, durS: Math.min(l.durS, (lines[i + 1]?.atS ?? total) - l.atS - 0.05, 8) })).filter((l) => l.durS >= 0.6);
  return parseRecipe({
    version: 2, format: "rare-moment", hookText: hook, hookEvidence: [`${star.name} ${odds}`.trim()], videoType,
    story: { goal: "", obstacle: "", result: `${star.name} ${odds}`.trim() },
    shots, lines: sorted, sfx: sfx.filter((s) => s.atS < total - 0.1).sort((a, b) => a.atS - b.atS), counters: [],
    music: { trackId: "auto", energy: "high", ...(payoffAt > 3 ? { dipAtS: payoffAt - 1 } : {}) },
    ending: { nameTag: (gameName.trim() || "Roblox").slice(0, 60) }, lengthS: Math.round(total * 10) / 10, experimental: false, language: "en",
  });
}
