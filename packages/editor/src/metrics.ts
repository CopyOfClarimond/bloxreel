// Advance widths of assets/fonts/font.ttf (Montserrat Black) for ASCII 32-126, in 1/1000 em. The space is 140 wider than in the font: the outline eats into it. Regenerate if the font file changes.
const ADVANCE = [
  440, 314, 489, 740, 657, 917, 777, 254, 381, 381, 473, 620, 304, 390, 304, 440, 692, 418, 608, 614, 712, 619, 661, 645, 678, 661, 304, 304,
  620, 620, 620, 606, 1037, 806, 773, 737, 826, 673, 644, 769, 804, 350, 574, 765, 617, 954, 804, 848, 743, 848, 745, 657, 654, 784, 786, 1206,
  762, 710, 687, 410, 440, 410, 620, 500, 600, 639, 700, 615, 705, 653, 426, 711, 702, 326, 334, 701, 326, 1040, 702, 678, 700, 700, 456, 565,
  460, 698, 644, 977, 645, 644, 570, 438, 320, 438, 620,
];
/** The same for assets/fonts/caption.ttf (TikTok Sans Bold), as in the font. */
const CAPTION_ADVANCE = [
  267, 406, 534, 694, 628, 1023, 774, 312, 432, 433, 520, 680, 342, 454, 341, 420, 686, 504, 653, 652, 703, 636, 658, 569, 694, 658, 341,
  372, 680, 680, 680, 620, 998, 724, 699, 739, 750, 611, 575, 770, 786, 331, 591, 728, 578, 940, 781, 814, 680, 814, 706, 670, 620, 752,
  703, 1019, 742, 698, 671, 404, 420, 404, 619, 502, 374, 594, 650, 565, 650, 605, 420, 644, 627, 297, 304, 601, 297, 905, 627, 642, 650,
  650, 420, 540, 412, 611, 582, 815, 601, 599, 552, 442, 324, 442, 680,
];
export const captionWidth = (text: string, size: number) =>
  ([...text].reduce((n, c) => n + (CAPTION_ADVANCE[c.codePointAt(0)! - 32] ?? 1023), 0) * size) / 1000;

/** And for assets/fonts/comic.ttf (Luckiest Guy). */
const COMIC_ADVANCE = [
  195, 279, 480, 606, 437, 725, 630, 232, 389, 382, 542, 456, 223, 382, 222, 505, 633, 388, 509, 528, 539, 531, 573, 506,
  571, 555, 248, 247, 455, 391, 455, 554, 665, 626, 594, 515, 583, 479, 487, 626, 626, 297, 510, 614, 452, 791, 704, 638,
  596, 691, 606, 531, 543, 623, 613, 908, 588, 607, 487, 366, 505, 365, 485, 302, 283, 626, 594, 513, 584, 577, 488, 627,
  626, 294, 510, 603, 451, 898, 652, 638, 597, 691, 606, 532, 545, 611, 614, 910, 595, 605, 496, 410, 287, 402, 576,
];
export const comicWidth = (text: string, size: number) =>
  ([...text].reduce((n, c) => n + (COMIC_ADVANCE[c.codePointAt(0)! - 32] ?? 910), 0) * size) / 1000;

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
