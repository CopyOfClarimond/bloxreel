import { EMOJI, type Recipe } from "@bloxreel/shared";
import { captionWidth, printable } from "./metrics";
import type { Assets, CaptionLine, EditPlan, Overlay } from "./types";

// The look of a post a player made himself: one plain caption, spoken words, chat bubbles. Nothing kicks or glows.

const CENTER_X = 540;
const MAX_W = 860;
const CAPTION = { size: 64, y: 300, lowY: 1270, lineH: 1.22 } as const;
const WORDS = { size: 100, y: 1235 } as const;
const BUBBLE = { size: 62, maxW: 700, padX: 48, padY: 34, lineH: 1.18, tail: 34 } as const;
/** Width against height of the bubble pictures (assets/bubble/b<10x>.png): the nearest one is stretched the least. */
const BUBBLE_SHAPES = [14, 20, 30, 42, 56];
/** The app's own buttons cover the right edge of the lower half. */
const EDGE = 40;

const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);
const file = (dir: string, name: string) => `${dir}${dir.includes("\\") ? "\\" : "/"}${name}.png`;

/** Balanced lines, as few as possible. */
export function wrap(text: string, size: number, maxW: number): string[] {
  const words = printable(text).split(" ").filter(Boolean);
  const fill = (w: number) => words.reduce<string[]>((out, word) => {
    const last = out.at(-1);
    if (last !== undefined && captionWidth(`${last} ${word}`, size) <= w) out[out.length - 1] = `${last} ${word}`;
    else out.push(word);
    return out;
  }, []);
  const best = fill(maxW);
  let w = maxW;
  while (w > 100 && fill(w - 20).length === best.length) w -= 20;
  return fill(w);
}

/** A spoken line cut into the two or three words that are on screen together, with the seconds they are said. */
export function wordGroups(text: string, atS: number, durS: number): { text: string; startS: number; endS: number }[] {
  const groups: string[][] = [[]];
  for (const w of printable(text).split(" ").filter(Boolean)) {
    const g = groups.at(-1)!;
    if (g.length && (g.length === 3 || [...g, w].join(" ").length > 15 || /[.,?!:]$/.test(g.at(-1)!))) groups.push([w]);
    else g.push(w);
  }
  // Said time grows with the letters; the voice rests a moment after a comma or a full stop.
  const weight = (g: string[]) => g.join("").length + 1.5 + (/[.?!]$/.test(g.at(-1)!) ? 5 : /[,:]$/.test(g.at(-1)!) ? 3 : 0);
  const list = groups.filter((g) => g.length), rest = list.length ? weight(list.at(-1)!) - list.at(-1)!.join("").length - 1.5 : 0;
  const total = list.reduce((n, g) => n + weight(g), 0) - rest;
  let t = atS;
  return list.map((g, i) => {
    const startS = t;
    t = i === list.length - 1 ? atS + durS : t + (weight(g) / total) * durS;
    return { text: g.join(" ").replace(/[.,:]+$/, ""), startS, endS: t };
  });
}

/** Text with emoji at its end: the letters are drawn, the emoji are pictures behind the last line. */
function caption(text: string, startS: number, endS: number, emojiDir: string | undefined, y: number): { captions: CaptionLine[]; overlays: Overlay[]; bottom: number } {
  const { size, lineH } = CAPTION;
  const emoji = emojiDir ? [...text].filter((c) => (EMOJI as readonly string[]).includes(c)).slice(0, 3) : [];
  const box = Math.round(size * 1.12), room = emoji.length ? emoji.length * box + 12 : 0;
  const parts = text.split("\n").flatMap((p) => wrap(p, size, MAX_W));
  if (parts.length && captionWidth(parts.at(-1)!, size) + room > MAX_W + 60) parts.push("");
  const captions: CaptionLine[] = [], overlays: Overlay[] = [];
  parts.forEach((line, i) => {
    const extra = i === parts.length - 1 ? room : 0, w = captionWidth(line, size), base = Math.round(y + i * size * lineH);
    if (line) captions.push({ text: line, cx: Math.round(CENTER_X - extra / 2), y: base, size, color: "white", outline: 7, startS, endS });
    if (extra) emoji.forEach((e, k) => overlays.push({
      path: file(emojiDir!, e.codePointAt(0)!.toString(16)), x: Math.round(CENTER_X - (w + extra) / 2 + w + 12 + k * box), y: Math.round(base - size * 0.9), w: box, h: box, startS, endS,
    }));
  });
  return { captions, overlays, bottom: y + (parts.length - 1) * size * lineH };
}

function bubble(text: string, at: { x: number; y: number }, startS: number, endS: number, dir: string): { captions: CaptionLine[]; overlays: Overlay[] } {
  const { size, padX, padY, lineH, tail } = BUBBLE;
  const lines = wrap(text, size, BUBBLE.maxW);
  const w = Math.max(150, Math.round(Math.max(...lines.map((l) => captionWidth(l, size))) + 2 * padX)), h = Math.round(size * 0.76 + (lines.length - 1) * size * lineH + 2 * padY);
  const tipX = clamp(at.x * 1080, EDGE + 60, 1080 - EDGE - 60), x = Math.round(clamp(tipX - w / 2, EDGE, 1080 - EDGE - w)), y = Math.round(clamp(at.y * 1920 - tail - h, 160, 1300));
  const shape = BUBBLE_SHAPES.reduce((a, b) => (Math.abs(b / 10 - w / h) < Math.abs(a / 10 - w / h) ? b : a));
  return {
    overlays: [
      { path: file(dir, "tail"), x: Math.round(tipX - 26), y: y + h - 2, w: 52, h: tail, startS, endS },
      { path: file(dir, `b${shape}`), x, y, w, h, startS, endS },
    ],
    captions: lines.map((l, i) => ({ text: l, cx: Math.round(x + w / 2), y: Math.round(y + padY + size * 0.74 + i * size * lineH), size, color: "0x1B1B1F", outline: 0, startS, endS })),
  };
}

/** Everything that lies on top of the picture, and the voice, for a recipe with a style. */
export function planPlain(recipe: Recipe, cuts: number[], totalS: number, assets: Assets): NonNullable<EditPlan["plain"]> {
  const captions: CaptionLine[] = [], overlays: Overlay[] = [], voice: { path: string; atS: number }[] = [];
  const add = (x: { captions: CaptionLine[]; overlays: Overlay[] }) => { captions.push(...x.captions); overlays.push(...x.overlays); };
  const lines = [...(recipe.voice ?? [])].map((l, i) => ({ ...l, rec: assets.voice?.[i] })).sort((a, b) => a.atS - b.atS);
  lines.forEach((l, i) => {
    const until = Math.min(lines[i + 1]?.atS ?? totalS, totalS), said = Math.min(l.rec?.durS ?? l.durS, until - l.atS);
    if (said <= 0.1) return;
    if (l.rec) voice.push({ path: l.rec.path, atS: l.atS });
    // A bubble stays to be read, but never over a cut: the head it points at is gone then. Spoken words go with the voice.
    const cut = Math.max(cuts.find((t) => t > l.atS + 0.01) ?? totalS, l.atS + said);
    if (recipe.style === "skit" && assets.bubbleDir) add(bubble(l.text, l.bubble ?? { x: 0.5, y: 0.4 }, l.atS, Math.min(until, cut, l.atS + Math.max(l.durS, said + 0.3)), assets.bubbleDir));
    else for (const g of wordGroups(l.text, l.atS, said)) captions.push({ text: g.text, cx: CENTER_X, y: WORDS.y, size: WORDS.size, color: "white", outline: 10, startS: g.startS, endS: g.endS });
  });
  if (recipe.style === "clip") add(caption(recipe.hookText, 0, totalS, assets.emojiDir, recipe.captionAt === "low" ? CAPTION.lowY : CAPTION.y));
  return { captions, overlays, voice };
}
