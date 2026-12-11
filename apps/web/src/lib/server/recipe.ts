import { FORMAT_IDS, parseRecipe, type Recipe } from "@bloxreel/shared";

export type MomentRow = { id: string; start_s: number; end_s: number; heuristic_score: number | null };

const MAX_SHOT_S = 4;

// No-AI recipe: one shot per clip in stored order (best-scored clip moved first as the hook), each a window of at most 4 s
// (from 25% into clips over 10 s), until about 15 s. Used in demo mode, when the brain has no key, and when it fails.
// Shot clipId is the moments.id the desktop chose at upload, so the renderer finds the clip file.
export function fallbackRecipe(moments: MomentRow[], gameName: string, videoType: Recipe["videoType"] = "gameplay_highlight"): Recipe {
  let best = 0;
  moments.forEach((m, i) => { if ((m.heuristic_score ?? 0) > (moments[best]!.heuristic_score ?? 0)) best = i; });
  const ordered = moments.length ? [moments[best]!, ...moments.filter((_, i) => i !== best)] : [];
  const shots: Recipe["shots"] = [];
  let total = 0;
  for (const m of ordered) {
    if (shots.length >= 20 || total >= 15) break;
    const len = m.end_s - m.start_s;
    const startS = len > 10 ? m.start_s + len * 0.25 : m.start_s;
    const endS = Math.min(m.end_s, startS + MAX_SHOT_S);
    if (endS <= startS) continue;
    shots.push({ clipId: m.id, startS, endS });
    total += endS - startS;
  }
  if (!shots.length) throw new Error("no usable clips");
  return parseRecipe({
    version: 1,
    format: FORMAT_IDS[0],
    hookId: "fallback",
    hookText: `${gameName} moment`.slice(0, 80),
    videoType,
    lengthS: Math.min(45, Math.max(15, Math.round(total))),
    shots,
    captions: [],
    music: { trackId: "auto", energy: "mid" },
    endCard: { gameName: gameName.slice(0, 60), cta: "Play now" },
    experimental: false,
    language: "en",
  });
}

const VIBES = ["hype", "chill", "funny", "epic"] as const;
// Track ids match assets/music/manifest.json ("<vibe>-<1..4>"); an unknown vibe falls back to hype.
export function pickTrack(vibe: unknown, rand: () => number = Math.random): string {
  const v = (VIBES as readonly unknown[]).includes(vibe) ? (vibe as string) : "hype";
  return `${v}-${1 + Math.min(3, Math.floor(rand() * 4))}`;
}

// A usable brain plan must be a non-empty Recipe[] whose shots all point at clips this video really has.
export function pickPlanned(out: unknown, momentIds: Set<string>): Recipe | null {
  if (!Array.isArray(out)) return null;
  for (const r of out) {
    const p = (() => { try { return parseRecipe(r); } catch { return null; } })();
    if (p && p.shots.every((s) => momentIds.has(s.clipId))) return p;
  }
  return null;
}
