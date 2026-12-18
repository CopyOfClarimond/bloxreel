import type { Lesson } from "@bloxreel/brain";

type LessonRow = { text: string; evidence: unknown; confidence: number; weight: number };
/** Strongest first. "Use more" / "Use less" from the dashboard moves a lesson by half its confidence. */
export function rankLessons(rows: LessonRow[]): Lesson[] {
  return rows
    .map((l) => ({ l, rank: l.confidence * (1 + l.weight / 2) }))
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 20)
    .map(({ l, rank }) => {
      const ev = Array.isArray(l.evidence) ? (l.evidence as { views?: number }[]) : [];
      return { text: l.text, evidence: `${ev.length} videos, ${ev.reduce((n, e) => n + (Number(e?.views) || 0), 0)} views`, weight: Math.min(1, rank) };
    });
}

export type MomentRow = { id: string; start_s: number; end_s: number; heuristic_score: number | null; note?: string | null };

export { fallbackRecipe } from "./fallback";

const VIBES = ["hype", "chill", "funny", "epic"] as const;
// Track ids match assets/music/manifest.json ("<vibe>-<1..4>"); an unknown vibe falls back to hype.
export function pickTrack(vibe: unknown, rand: () => number = Math.random): string {
  const v = (VIBES as readonly unknown[]).includes(vibe) ? (vibe as string) : "hype";
  return `${v}-${1 + Math.min(3, Math.floor(rand() * 4))}`;
}

/** Name, description and genre from Roblox's public games API. Written by the game's owner: data for the prompt, nothing more. Null on any problem. */
export async function fetchGameInfo(universeId: number): Promise<{ name: string; description: string; genre: string } | null> {
  try {
    const res = await fetch(`https://games.roblox.com/v1/games?universeIds=${universeId}`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const g = ((await res.json()) as { data?: Record<string, unknown>[] }).data?.[0];
    if (!g) return null;
    const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001F\u007F]+/g, " ").trim().slice(0, max) : "");
    const genre = [text(g.genre_l1, 40), text(g.genre_l2, 40)].filter(Boolean).join(", ") || text(g.genre, 40);
    return { name: text(g.name, 100), description: text(g.description, 1000), genre };
  } catch {
    return null;
  }
}
