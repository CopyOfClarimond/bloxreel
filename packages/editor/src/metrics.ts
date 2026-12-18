// Advance widths of assets/fonts/font.ttf (Montserrat Black) for ASCII 32-126, in 1/1000 em. The space is 140 wider than in the font: the outline eats into it. Regenerate if the font file changes.
const ADVANCE = [
  440, 314, 489, 740, 657, 917, 777, 254, 381, 381, 473, 620, 304, 390, 304, 440, 692, 418, 608, 614, 712, 619, 661, 645, 678, 661, 304, 304,
  620, 620, 620, 606, 1037, 806, 773, 737, 826, 673, 644, 769, 804, 350, 574, 765, 617, 954, 804, 848, 743, 848, 745, 657, 654, 784, 786, 1206,
  762, 710, 687, 410, 440, 410, 620, 500, 600, 639, 700, 615, 705, 653, 426, 711, 702, 326, 334, 701, 326, 1040, 702, 678, 700, 700, 456, 565,
  460, 698, 644, 977, 645, 644, 570, 438, 320, 438, 620,
];
const WIDEST = 1206; // any other letter counts as the widest one, so it can never be wider than planned

export const textWidth = (text: string, size: number) =>
  ([...text].reduce((n, c) => n + (ADVANCE[c.codePointAt(0)! - 32] ?? WIDEST), 0) * size) / 1000;

/** Straight quotes, and only letters the font has (Latin, Cyrillic): no emoji boxes on screen. */
export const printable = (text: string) =>
  text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...")
    .replace(/[^\x20-\x7E¡-ſЀ-џ]/gu, " ").replace(/\s+/g, " ").trim();

/** One line if it fits (down to 80% size), else two balanced lines (three if allowed), shrinking until they fit. Never wider than maxW. */
export function fitText(text: string, maxW: number, size: number, maxLines = 2): { lines: string[]; size: number } {
  const t = printable(text);
  if (!t) return { lines: [], size };
  for (let s = size; s >= size * 0.8; s -= 2) if (textWidth(t, s) <= maxW) return { lines: [t], size: s };
  const words = t.split(" ");
  for (let s = size; s >= 24; s -= 2) {
    let best: string[] | undefined, bestW = maxW;
    for (let i = 1; i < words.length; i++) {
      const pair = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
      const w = Math.max(...pair.map((l) => textWidth(l, s)));
      if (w <= bestW) { best = pair; bestW = w; }
    }
    if (best) return { lines: best, size: s };
    if (maxLines > 2 && words.length > 2) {
      let three: string[] | undefined, w3 = maxW;
      for (let i = 1; i < words.length - 1; i++) for (let j = i + 1; j < words.length; j++) {
        const trio = [words.slice(0, i).join(" "), words.slice(i, j).join(" "), words.slice(j).join(" ")];
        const w = Math.max(...trio.map((l) => textWidth(l, s)));
        if (w <= w3) { three = trio; w3 = w; }
      }
      if (three) return { lines: three, size: s };
    }
    if (textWidth(t, s) <= maxW) return { lines: [t], size: s };
  }
  let cut = t;
  while (textWidth(`${cut}...`, 24) > maxW) cut = cut.slice(0, -1);
  return { lines: [`${cut.trimEnd()}...`], size: 24 };
}
