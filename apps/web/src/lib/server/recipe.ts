import { FORMAT_IDS, parseRecipe, type Recipe } from "@bloxreel/shared";

export type MomentRow = { id: string; start_s: number; end_s: number; heuristic_score: number | null };

const MAX_SHOT_S = 8;

// No-AI recipe: best moments first, each shot capped at 8 s, until about 15 s. Used in demo mode and when the brain has no key.
// Shot clipId is the moments.id the desktop chose at upload, so the renderer finds the clip file.
export function fallbackRecipe(moments: MomentRow[], gameName: string, videoType: Recipe["videoType"] = "gameplay_highlight"): Recipe {
  const ranked = [...moments].sort((a, b) => (b.heuristic_score ?? 0) - (a.heuristic_score ?? 0));
  const shots: Recipe["shots"] = [];
  let total = 0;
  for (const m of ranked) {
    if (shots.length >= 20 || total >= 15) break;
    const endS = Math.min(m.end_s, m.start_s + MAX_SHOT_S);
    if (endS <= m.start_s) continue;
    shots.push({ clipId: m.id, startS: m.start_s, endS });
    total += endS - m.start_s;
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
    music: { trackId: "default", energy: "mid" },
    endCard: { gameName: gameName.slice(0, 60), cta: "Play now" },
    experimental: false,
    language: "en",
  });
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
