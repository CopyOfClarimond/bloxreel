import { shownS, type Look, type Recipe, type Shot } from "@bloxreel/shared";
import { captionWidth, comicWidth, printable, textWidth } from "./metrics";
import type { Assets, CaptionLine, ClipInfo, EditPlan, Overlay } from "./types";

// Somebody tells about a game: every few words get their own picture, and the picture changes on the word.
// Three looks, measured on videos that work (docs/talk-format.md).

const CX = 540;
const PUNCH = { size: 86, y: 1395, lineH: 1.02, maxW: 820 } as const;
const REVEAL = { size: 78, y: 1330 } as const;
const COMIC = { size: 150, y: 1190, maxW: 900 } as const;
const TITLE = { size: 122, y: 860, lineH: 1.12, maxW: 900 } as const;
const TAG = { x: 220, y: 410, w: 640, h: 116 } as const;
const YELLOW = "0xFFE81A", RED = "0xFF3B30", PURPLE = "0xB14CFF";
/** The picture card of the comic look: over the title, and again with the game's name. */
const CARD = { size: 620, titleY: 560, nameY: 420 } as const;
/** The owner's tweaks. gameDb = the game's sounds under the voice; 0.5 (-6 dB) is its level, so even "loud" stays under the voice. */
const CAPTION_K = { small: 0.82, normal: 1, big: 1.2 } as const;
const COLORS = { yellow: YELLOW, green: "0x5CFF5C", pink: "0xFF4FA3", blue: "0x3AA8FF", white: "white" } as const;
export const GAME_DB = { quiet: -6, normal: 0, loud: 4 } as const;
/** The bigger letters of a tweak, made smaller again when the widest word would not fit. */
const sized = (texts: string[], look: Look, base: number, k: number, maxW: number) =>
  k <= 1 ? Math.round(base * k) : Math.floor(Math.min(base * k, ...texts.map((t) => (base * k * maxW) / WIDTH[look](t, base * k))));
/** The last picture stays a moment after the last word. */
export const TAIL_S = 0.6;
const FPS = 30;
const frames = (s: number) => Math.round(s * FPS) / FPS;
const file = (dir: string, name: string) => `${dir}${dir.includes("\\") ? "\\" : "/"}${name}.png`;
const bare = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}+]/gu, "");
const WIDTH: Record<Look, (t: string, size: number) => number> = { punch: textWidth, reveal: captionWidth, comic: comicWidth };

/**
 * Puts every cut on the voice: shot i lasts as long as line i is really said. A line that goes on in the same recording
 * goes on without a jump. Needs one recorded line per shot, which is what the writer makes.
 */
export function fitTalk(recipe: Recipe, clips: Record<string, ClipInfo>, voice: { durS: number }[]): Recipe {
  let said = 0, before = 0;
  let prev: { shot: Shot; planned: number } | undefined;
  const lines: NonNullable<Recipe["voice"]> = [];
  const shots = recipe.shots.map((s, i) => {
    const atS = said, last = i === recipe.shots.length - 1;
    said += voice[i]!.durS;
    lines.push({ ...recipe.voice![i]!, atS, durS: Math.max(0.4, voice[i]!.durS) });
    const cut = frames(said + (last ? TAIL_S : 0)), durS = Math.max(1 / FPS, cut - before);
    before = Math.max(cut, before + 1 / FPS);
    const goesOn = prev && prev.shot.clipId === s.clipId && Math.abs(prev.planned - s.startS) < 0.6;
    // Said slower than planned: start a little earlier, so the shot does not run on after its thing has left the picture.
    const early = Math.min(0.6, Math.max(0, durS - (s.endS - s.startS)));
    // Planned after the shot before it: starting early must not show its seconds again.
    const floor = prev && prev.shot.clipId === s.clipId && s.startS >= prev.planned ? prev.shot.endS : 0;
    const lengthS = clips[s.clipId]!.durationS, startS = Math.max(0, Math.min(goesOn ? prev!.shot.endS : Math.max(floor, s.startS - early), lengthS - durS));
    const over = durS - lengthS; // a clip shorter than its words: its last picture stays
    const shot: Shot = { ...s, speed: 1, freezeEndS: over > 0 ? over : undefined, startS, endS: startS + Math.min(durS, lengthS) };
    prev = { shot, planned: s.endS };
    return shot;
  });
  return { ...recipe, shots, voice: lines, lengthS: shots.reduce((n, s) => n + shownS(s), 0) };
}

type Said = { text: string; key: boolean; startS: number; endS: number; line: number };
/** Every word with the seconds it is heard. Without measured words they are spread by their length. */
export function saidWords(recipe: Recipe, voice: Assets["voice"]): Said[] {
  return (recipe.voice ?? []).flatMap((l, line) => {
    const words = printable(l.text).split(" ").filter(Boolean), rec = voice?.[line], keys = new Set((l.key ?? "").split(" ").map(bare).filter(Boolean));
    const durS = rec?.durS ?? l.durS, total = words.join("").length + words.length;
    let t = 0;
    return words.map((text, i): Said => {
      const from = t;
      t += ((text.length + 1) / total) * durS;
      const w = rec?.words?.length === words.length ? rec.words[i]! : { from, to: t };
      return { text, key: keys.has(bare(text)), startS: l.atS + w.from, endS: l.atS + w.to, line };
    });
  });
}

const clean = (w: string) => w.replace(/^["'(]+|[.,:;"')]+$/g, "");
/** Words that are on screen together: they never run over a full stop or a pause. */
function groups(words: Said[], max: number, chars: number): Said[][] {
  const out: Said[][] = [];
  for (const w of words) {
    const g = out.at(-1), last = g?.at(-1);
    if (g && last && g.length < max && [...g, w].map((x) => clean(x.text)).join(" ").length <= chars && !/[.!?,:]$/.test(last.text) && w.startS - last.endS < 0.35) g.push(w);
    else out.push([w]);
  }
  return out;
}

/** Centred lines, each word on its own spot, so one of them can change its colour. */
function place(texts: string[], look: Look, size: number, maxW: number): { text: string; cx: number; line: number }[] {
  const width = WIDTH[look], gap = size * 0.3, rows: { text: string; w: number; i: number }[][] = [[]];
  texts.forEach((text, i) => {
    const w = width(text, size), row = rows.at(-1)!;
    if (row.length && row.reduce((n, x) => n + x.w + gap, 0) + w > maxW) rows.push([{ text, w, i }]);
    else row.push({ text, w, i });
  });
  return rows.flatMap((row, line) => {
    let x = CX - (row.reduce((n, r) => n + r.w, 0) + gap * (row.length - 1)) / 2;
    return row.map((r) => { const cx = Math.round(x + r.w / 2); x += r.w + gap; return { text: r.text, cx, line }; });
  });
}

/** Everything over the picture of a talk video. cuts: the second each shot starts. */
export function planTalk(recipe: Recipe, cuts: number[], totalS: number, assets: Assets, clips: Record<string, ClipInfo>): NonNullable<EditPlan["plain"]> & { flashes: number[] } {
  const look = recipe.look ?? "punch", words = saidWords(recipe, assets.voice), lines = recipe.voice ?? [];
  const captions: CaptionLine[] = [], overlays: Overlay[] = [], cards: NonNullable<NonNullable<EditPlan["plain"]>["cards"]> = [];
  const until = (i: number, all: Said[][]) => Math.min(all[i + 1]?.[0]!.startS ?? totalS, all[i]!.at(-1)!.endS + 0.4, totalS);
  const name = printable(recipe.ending.nameTag);
  const tw = recipe.tweaks ?? {}, k = CAPTION_K[tw.captionSize ?? "normal"], picked = tw.captionColor && COLORS[tw.captionColor];

  if (look === "punch") {
    const all = groups(words, 4, 26);
    all.forEach((g, i) => {
      const end = until(i, all), texts = g.map((w) => clean(w.text).toUpperCase()), size = sized(texts, look, PUNCH.size, k, PUNCH.maxW), put = place(texts, look, size, PUNCH.maxW);
      const rows = put.at(-1)!.line;
      put.forEach((p, j) => {
        const base = { text: p.text, cx: p.cx, y: Math.round(PUNCH.y + (p.line - rows / 2) * size * PUNCH.lineH), size, outline: 9, font: "black" as const, startS: g[0]!.startS, endS: end };
        captions.push({ ...base, color: "white", shadow: 8 });
        // The word that is heard right now lights up; a key word lights up red.
        captions.push({ ...base, color: picked ?? (g[j]!.key ? RED : YELLOW), startS: g[j]!.startS, endS: g[j + 1]?.startS ?? end });
      });
    });
  } else if (look === "reveal") {
    const all = groups(words, 3, 16);
    all.forEach((g, i) => {
      const texts = g.map((w) => (w.key ? clean(w.text).toUpperCase() : clean(w.text))), size = sized(texts, look, REVEAL.size, k, 900), put = place(texts, look, size, 900);
      put.forEach((p, j) => captions.push({ text: p.text, cx: p.cx, y: REVEAL.y, size, color: g[j]!.key ? picked ?? PURPLE : "white", outline: g[j]!.key ? 11 : 9, shadow: 4, startS: g[0]!.startS, endS: until(i, all) }));
    });
  } else {
    // The first line is the title: whole and still, over a picture that has to be explained.
    const heading = printable(recipe.hookText).split(" "), titleSize = sized(heading, look, TITLE.size, k, TITLE.maxW);
    const title = place(heading, look, titleSize, TITLE.maxW), titleEnd = cuts[1] ?? totalS;
    for (const p of title) captions.push({ text: p.text, cx: p.cx, y: Math.round(TITLE.y + p.line * titleSize * TITLE.lineH), size: titleSize, color: "white", outline: 13, shadow: 6, font: "comic", startS: 0, endS: titleEnd });
    const last = lines.length - 1, first = bare(name.split(" ")[0] ?? "");
    const lastWords = words.filter((w) => w.line === last);
    const nameAt = name ? (lastWords.filter((w) => bare(w.text) === first).at(-1)?.startS ?? cuts[last] ?? totalS) : totalS;
    const cover = recipe.shots[recipe.cover ?? 0];
    if (cover) for (const [y, startS, endS] of [[CARD.titleY, 0, titleEnd], [CARD.nameY, nameAt, totalS]] as const) if (endS - startS > 0.2) {
      const c = clips[cover.clipId]!, z = cover.focus ?? { x: 0.5, y: 0.5, zoom: 1 }, side = Math.floor(Math.min(c.width, c.height) / z.zoom / 2) * 2;
      const at = (f: number, full: number) => Math.floor(Math.min(Math.max(f * full - side / 2, 0), full - side) / 2) * 2;
      cards.push({ path: c.path, atS: (cover.startS + cover.endS) / 2, crop: { w: side, h: side, x: at(z.x, c.width), y: at(z.y, c.height) }, x: (1080 - CARD.size) / 2, y, size: CARD.size, startS, endS });
    }
    const one = words.filter((w) => w.line > 0 && w.startS < nameAt - 0.01);
    one.forEach((w, i) => {
      const text = clean(w.text), size = Math.min(Math.round(COMIC.size * k), Math.floor((COMIC.size * COMIC.maxW) / comicWidth(text, COMIC.size)));
      captions.push({ text, cx: CX, y: COMIC.y, size, color: w.key ? picked ?? RED : "white", outline: 14, shadow: 7, font: "comic", pop: true, startS: w.startS, endS: Math.min(one[i + 1]?.startS ?? nameAt, w.endS + 0.4) });
    });
    if (name) {
      // Never wider than the frame, also with one very long word.
      const size = Math.min(sized(name.split(" "), look, Math.min(120, Math.floor((120 * 2 * 760) / comicWidth(name, 120))), k, 900), ...name.split(" ").map((w) => Math.floor((900 * 100) / comicWidth(w, 100))));
      for (const p of place(name.split(" "), look, size, 900)) captions.push({ text: p.text, cx: p.cx, y: Math.round(CARD.nameY + CARD.size + size * 1.05 + p.line * size * 1.08), size, color: "white", outline: 13, shadow: 6, font: "comic", startS: nameAt, endS: totalS + 1 });
    }
  }

  if (assets.talkDir && tw.arrows !== "none") lines.forEach((l, i) => {
    const startS = cuts[i]!, endS = cuts[i + 1] ?? totalS;
    // The tip of the drawn arrow is 16, 40 from its corner; mirrored when there is no room on the right.
    if (l.arrow) {
      const left = l.arrow.x > 0.66;
      overlays.push({ path: file(assets.talkDir!, "arrow"), x: Math.round(l.arrow.x * 1080 - (left ? 304 : 16)), y: Math.round(l.arrow.y * 1920 - 40), w: 320, h: 200, bob: true, flip: left, startS, endS: Math.min(endS, startS + 1.2) }); // what it points at may move on
    } else if (/\bsave (this|the|it)\b/i.test(l.text)) overlays.push({ path: file(assets.talkDir!, "swing"), x: 660, y: 960, w: 270, h: 306, bob: true, startS, endS });
  });

  // From a quarter of the video to its last word, the name is uncovered a little at a time: a clock that pays out at the end.
  const from = look === "reveal" && name && assets.talkDir ? cuts.find((t) => t > totalS * 0.2) ?? 0 : undefined;
  const whole = assets.voice?.[0];
  return {
    captions, overlays, cards, voice: whole && tw.voice !== "none" ? [{ path: whole.path, atS: 0 }] : [],
    talk: { whip: look === "comic", ...(tw.gameSound && { gameDb: GAME_DB[tw.gameSound] }) },
    ...(from === undefined ? {} : { tag: { ...TAG, label: "GAME NAME:", name, size: Math.floor(Math.min(74, (74 * (TAG.w - 60)) / textWidth(name, 74))), dir: assets.talkDir!, startS: from, endS: totalS, fullS: totalS - TAIL_S } }),
    flashes: look === "comic" ? lines.flatMap((l, i) => (i > 0 && l.key && i % 3 === 0 ? [cuts[i]!] : [])) : [],
  };
}
