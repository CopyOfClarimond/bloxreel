import { z } from "zod";
import { LIMITS } from "./plans";
import type { Shape } from "./recipe";

// What a user may ask for when a video is made again, and what we remember of it.

export const WISH_MAX = LIMITS.wishMaxChars;

/** NFKC, no control, zero-width or bidi characters, single spaces, cut. */
export const cleanWish = (text: string, max: number = WISH_MAX): string =>
  Array.from(text.normalize("NFKC").replace(/[\s\p{Cc}]+/gu, " ").replace(/[\p{Cf}\p{Co}\p{Cs}\u034F\u115F\u1160\u3164\uFFA0]/gu, "").replace(/ {2,}/g, " ").trim()).slice(0, max).join("").trim();

/** Worth an AI call: 3 characters or more and at least 2 letters. */
export const isWish = (text: string): boolean => {
  const t = cleanWish(text);
  return t.length >= 3 && (t.match(/\p{L}/gu)?.length ?? 0) >= 2;
};

export const TweaksSchema = z.object({
  captionSize: z.enum(["small", "normal", "big"]).optional(),
  captionColor: z.enum(["yellow", "green", "pink", "blue", "white"]).optional(),
  gameSound: z.enum(["quiet", "normal", "loud"]).optional(),
  look: z.enum(["punch", "reveal", "comic"]).optional(),
  voice: z.enum(["keep", "none"]).optional(),
  arrows: z.enum(["keep", "none"]).optional(),
});
export type Tweaks = z.infer<typeof TweaksSchema>;

export const PrefsSchema = z.object({ tweaks: TweaksSchema.default({}), wishes: z.array(z.string().max(120)).max(4).default([]) });
export type Prefs = z.infer<typeof PrefsSchema>;

export const TASTE_LINES = 8;
/** All remembered notes as one: the newest wins. Rows that do not parse are skipped. */
export function mergePrefs(newestFirst: unknown[]): { tweaks: Tweaks; taste: string[] } {
  const tweaks: Record<string, string> = {}, taste = new Set<string>();
  for (const raw of newestFirst) {
    const p = PrefsSchema.safeParse(raw);
    if (!p.success) continue;
    for (const [k, v] of Object.entries(p.data.tweaks)) if (v) tweaks[k] ??= v;
    for (const w of p.data.wishes) if (taste.size < TASTE_LINES) taste.add(w);
  }
  return { tweaks: tweaks as Tweaks, taste: [...taste] };
}

/** The script a new version starts from. */
export type Script = { title: string; beats: string[]; shape?: Shape };
export const scriptOf = (r: { hookText: string; shape?: Shape; voice?: { text: string }[]; lines?: { text: string }[] }): Script =>
  ({ title: r.hookText, beats: (r.voice?.length ? r.voice : r.lines ?? []).map((l) => l.text), ...(r.shape && { shape: r.shape }) });

export const IdeaSchema = z.object({
  format: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1).max(80),
  angle: z.string().trim().min(1).max(240),
  skeleton: z.array(z.string().trim().min(1).max(120)).min(3).max(6),
  sourceUrl: z.string().url().startsWith("https://").max(500),
});
export type Idea = z.infer<typeof IdeaSchema>;

/** The one-tap examples under the change box: on the website, and in the test kit. Tapping one again is no repeat. */
export const WEB_CHIPS = ["Bigger captions", "Another idea", "More excited voice", "Show the shop", "Less game sound", "Other style"] as const;
export const KIT_CHIPS = ["Bigger captions", "Louder game sound", "Another idea", "No voice"] as const;
export const isChip = (wish: string): boolean => [...WEB_CHIPS, ...KIT_CHIPS].some((c) => c.toLowerCase() === wish.toLowerCase());
