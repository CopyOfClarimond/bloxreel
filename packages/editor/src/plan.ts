import { BEAT_SLACK_S, readS, type Recipe, type SfxId, type Shot } from "@bloxreel/shared";
import tracks from "../../../assets/music/manifest.json";
import { EditError } from "./errors";
import { fitText, printable, textWidth } from "./metrics";
import { planPlain } from "./plain";
import { planTalk } from "./talk";
import type { Assets, ClipInfo, Counter, EditPlan, PlanOpts, Rect, Segment, TextBlock, Word } from "./types";

export const FPS = 30;
/** Clear of the app buttons and captions on a 1080x1920 frame, centred on the picture. Only the watermark, the hook and the texts around a wide shot may leave it. */
export const SAFE = { left: 130, right: 950, top: 288, bottom: 1290 } as const;
/** Width against height of a wide shot: shows two thirds of a 16:9 recording. A square cut work tables and signs off. */
export const WIDE = 1.25;
/** The blur above the picture of a wide shot, below the top bar of the apps. Texts go here so they do not cover the subject. */
export const BAND = { top: 150, bottom: (1920 - 1080 / WIDE) / 2 } as const;
/** Where the game name ends when a line has taken the band: the lower part of the picture. */
export const LOW_TAG_BOTTOM = 1370;
const CENTER_X = 540;
const HOOK_Y = 170, PREMISE_Y = 300, COUNTER_Y = 640, LINES_MID_Y = 1130;
const BAND_MID_Y = 345;
const LINE_H = 1.08;
/** Black outline as a part of the letter size. */
export const STROKE = 0.1;
const WORD_GAP_S = 0.07;
const TAG_S = 1.6;
/** The flat last screen: long enough to read a name and "play now", too short to swipe on. */
export const END_CARD_S = 2.2;
const EPS = BEAT_SLACK_S;
const WHITE = "white", GOLD = "0xFFD60A", GREEN = "0x5CFF5C", RED = "0xFF4B4B";
/** How hard an effect hits the picture. */
const POWER: Partial<Record<SfxId, number>> = { boom: 0.2, hit: 0.15, thud: 0.13, bonk: 0.1, fail: 0.08, level: 0.07, ding: 0.06 };

/** The play button of the last screen. */
export const END_BUTTON = { x: 175, y: 1000, w: 730, h: 190 } as const;

const frames = (s: number) => Math.round(s * FPS) / FPS;
const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);
const even = (x: number) => Math.floor(x / 2) * 2;

/** Largest crop of this aspect ratio, as close to the focus point as the picture allows. */
function cropAround(c: ClipInfo, aspect: number, fx: number, fy: number): Rect {
  const w = even(Math.min(c.width, c.height * aspect));
  const h = even(Math.min(c.height, c.width / aspect));
  return { w, h, x: even(clamp(fx * c.width - w / 2, 0, c.width - w)), y: even(clamp(fy * c.height - h / 2, 0, c.height - h)) };
}

function check(shot: Shot, i: number, clip: ClipInfo | undefined): ClipInfo {
  if (!clip) throw new EditError("UNKNOWN_CLIP", `shot ${i}: unknown clipId "${shot.clipId}"`);
  if (![clip.durationS, clip.width, clip.height, clip.fps].every((n) => Number.isFinite(n) && n > 0)) {
    throw new EditError("BAD_CLIP_INFO", `clip "${shot.clipId}" has invalid duration/size/fps`);
  }
  if (shot.startS < 0 || shot.endS <= shot.startS || shot.endS > clip.durationS + EPS) {
    throw new EditError("BAD_RANGE", `shot ${i}: ${shot.startS}-${shot.endS} outside clip "${shot.clipId}" (${clip.durationS}s)`);
  }
  return clip;
}
function segment(shot: Shot, clip: ClipInfo, startS: number, hits: Segment["hits"]): Segment {
  const { x, y, zoom } = shot.focus ?? { x: 0.5, y: 0.5, zoom: 1 };
  const crop = cropAround(clip, shot.frame === "wide" ? WIDE : 9 / 16, x, y);
  return {
    clipId: shot.clipId, path: clip.path, hasAudio: clip.hasAudio !== false,
    inS: shot.startS, outS: shot.endS, speed: shot.speed, startS,
    durS: frames((shot.endS - shot.startS) / shot.speed + (shot.freezeEndS ?? 0)),
    frame: shot.frame, crop,
    backdrop: shot.frame === "wide" ? cropAround(clip, 9 / 16, 0.5, 0.5) : undefined,
    zoom: { to: zoom, x: clamp((x * clip.width - crop.x) / crop.w, 0, 1), y: clamp((y * clip.height - crop.y) / crop.h, 0, 1) }, hits,
  };
}

const shown = (s: Shot) => frames((s.endS - s.startS) / s.speed + (s.freezeEndS ?? 0));
/**
 * Moves every cut to the nearest beat by making the shot before it a little shorter or longer.
 * Returns the new shots and a map from old to new seconds, so texts and effects stay on their picture.
 */
function snapToBeat(shots: Shot[], clips: Record<string, ClipInfo>, trackId: string): { shots: Shot[]; at: (t: number) => number; musicFromS: number } {
  const track = tracks.find((t) => t.trackId === trackId);
  const same = { shots, at: (t: number) => t, musicFromS: track?.beatS ?? 0 };
  if (!track) return same;
  const step = 60 / track.bpm > 0.5 ? 30 / track.bpm : 60 / track.bpm;
  const marks: [number, number][] = [[0, 0]];
  let before = 0, after = 0;
  const out = shots.map((s, i) => {
    const d = shown(s);
    before += d;
    let dur = d;
    if (i < shots.length - 1) {
      const room = Math.min(0.2, (clips[s.clipId]!.durationS - s.endS) / s.speed);
      const beat = Math.round((after + d) / step) * step - after;
      const want = beat - d > room ? beat - step : beat;
      if (want >= 0.45) dur = want;
    }
    after += dur;
    marks.push([before, after]);
    return { ...s, endS: s.endS + (dur - d) * s.speed };
  });
  if (after < 12.2 && after < before) return same; // too short for a valid video: rather off the beat
  const at = (t: number) => {
    const found = marks.findIndex((m) => m[0] >= t);
    const k = found < 0 ? marks.length - 1 : Math.max(1, found); // past the last shot = the end, not the first shot
    const [a0, b0] = marks[k - 1]!, [a1, b1] = marks[k] ?? marks[marks.length - 1]!;
    return a1 > a0 ? b0 + ((Math.min(t, a1) - a0) / (a1 - a0)) * (b1 - b0) : b0;
  };
  return { shots: out, at, musicFromS: track.beatS };
}

const isNumber = (w: string) => /^[+x$-]?\d/i.test(w);
const blockH = (n: number, size: number) => size * 0.7 + (n - 1) * size * LINE_H;
type Style = { size: number; maxLines: number; color?: string; accent?: string; top: (h: number) => number; startS: number; endS: number; gapS?: number };
/** Centred words that pop in one after the other. Numbers get the accent colour; without a number the last word does. */
function block(text: string, s: Style): TextBlock | undefined {
  const { lines, size } = fitText(text, (SAFE.right - SAFE.left) / (1 + STROKE / 4) - s.size * STROKE * 2, s.size, s.maxLines);
  if (!lines.length) return undefined;
  const top = s.top(blockH(lines.length, size));
  const total = lines.join(" ").split(" ").length, anyNumber = lines.some((l) => l.split(" ").some(isNumber));
  let k = 0;
  const words = lines.flatMap((line, i): Word[] => {
    let x = CENTER_X - textWidth(line, size) / 2;
    return line.split(" ").map((w) => {
      const tw = textWidth(w, size), cx = x + tw / 2, last = k === total - 1;
      x += tw + textWidth(" ", size);
      return {
        text: w, cx: Math.round(cx), y: Math.round(top + size * 0.7 + i * size * LINE_H), size, w: tw + 2 * size * STROKE,
        color: s.accent && (isNumber(w) || (!anyNumber && last && total > 1)) ? s.accent : (s.color ?? WHITE), atS: s.startS + k++ * (s.gapS ?? WORD_GAP_S),
      };
    });
  });
  return { words, startS: s.startS, endS: s.endS };
}

const bottom = (t: TextBlock) => Math.max(...t.words.map((w) => w.y + w.size * (0.25 + STROKE)));
/** The biggest version of a text that stays inside the band, off the game's own bar. */
function fitBand(make: (size: number) => TextBlock | undefined, size: number): TextBlock | undefined {
  let b = make(size);
  while (b && bottom(b) > BAND.bottom) b = make((size -= 4));
  return b;
}

/** Is the shot that fills most of this time a wide one? */
function mostlyWide(segments: Segment[], from: number, to: number): boolean {
  const overlap = (s: Segment) => Math.min(to, s.startS + s.durS) - Math.max(from, s.startS);
  return segments.reduce((a, b) => (overlap(b) > overlap(a) ? b : a)).frame === "wide";
}

type Line = TextBlock & { wide: boolean; inBand: boolean };
function storyLines(recipe: Recipe, segments: Segment[], at: (t: number) => number, totalS: number): Line[] {
  const sorted = [...recipe.lines].sort((a, b) => a.atS - b.atS);
  // Cuts move up to 0.2 s to the beat, so the hook's reading time may miss by that much.
  const hookReadS = readS(recipe.hookText) - 0.2;
  return sorted.flatMap((l, i) => {
    const startS = at(l.atS), endS = Math.min(at(l.atS + l.durS), sorted[i + 1] ? at(sorted[i + 1]!.atS) : Infinity, totalS);
    if (!printable(l.text) || endS - startS < 0.3) return [];
    const accent = l.role === "obstacle" ? RED : l.role === "result" ? GREEN : GOLD;
    const wide = mostlyWide(segments, startS, endS), inBand = wide && startS >= hookReadS;
    const make = (size: number, midY: number) => block(l.text, { size, maxLines: 3, accent, startS, endS, top: (h) => midY - h / 2 });
    const size = l.role === "result" ? 104 : 92, b = inBand ? fitBand((n) => make(n, BAND_MID_Y), size) : make(size, LINES_MID_Y);
    return b ? [{ ...b, wide, inBand }] : [];
  });
}

const sfxOf = (effects: Recipe["sfx"], { sfxDir }: Assets, totalS: number) =>
  // Windows \\?\ paths take no forward slash
  sfxDir ? effects.filter((s) => s.atS < totalS).map((s) => ({ ...s, path: `${sfxDir}${sfxDir.includes("\\") ? "\\" : "/"}${s.id}.wav` })) : [];

/** In a plain video the zoom is a fixed closer crop (it also hides the bars of a cutscene), never a move. */
function cropToZoom(s: Segment): Segment {
  const w = even(s.crop.w / s.zoom.to), h = even(s.crop.h / s.zoom.to);
  return { ...s, hits: [], zoom: { to: 1, x: 0.5, y: 0.5 }, crop: { w, h, x: even(s.crop.x + (s.crop.w - w) * s.zoom.x), y: even(s.crop.y + (s.crop.h - h) * s.zoom.y) } };
}

export function planEdit(recipe: Recipe, clips: Record<string, ClipInfo>, assets: Assets, opts: PlanOpts = {}): EditPlan {
  // Also reached with recipes saved by an older version of the app.
  if (recipe.version !== 2) throw new EditError("BAD_RECIPE", "this recipe version is not supported");
  if (!recipe.shots.length) throw new EditError("EMPTY", "no shots");
  recipe.shots.forEach((s, i) => check(s, i, clips[s.clipId]));
  const { shots, at, musicFromS } = assets.musicPath ? snapToBeat(recipe.shots, clips, recipe.music.trackId) : { shots: recipe.shots, at: (t: number) => t, musicFromS: 0 };
  const effects = recipe.sfx.map((s) => ({ ...s, atS: at(s.atS) }));
  const segments: Segment[] = [];
  let totalS = 0;
  for (const shot of shots) {
    const from = totalS, dur = shown(shot);
    const hits = effects.flatMap((e) => (POWER[e.id] && e.atS >= from - 0.01 && e.atS < from + dur - 0.01 ? [{ atS: Math.max(0, e.atS - from), power: POWER[e.id]! }] : []));
    segments.push(segment(shot, clips[shot.clipId]!, from, hits));
    totalS = frames(from + dur);
  }

  if (recipe.style === "talk" && recipe.look !== "punch") {
    // These looks say the name themselves, so nothing comes after the last word.
    const { flashes, ...plain } = planTalk(recipe, segments.map((s) => s.startS), totalS, assets, clips);
    const cuts = segments.filter((s, i) => i > 0 && s.clipId !== segments[i - 1]!.clipId).map((s) => s.startS);
    return {
      totalS, segments: segments.map(cropToZoom), assets, counters: [], lines: [], flashes, musicFromS, plain, watermark: opts.watermark,
      sfx: sfxOf([...effects, ...(plain.talk!.whip ? cuts.filter((_, i) => i % 2 === 0).map((atS) => ({ id: "whoosh" as const, atS })) : [])], assets, totalS),
    };
  }
  if (recipe.style) {
    const name = printable(recipe.ending.nameTag), endS = name ? frames(totalS + END_CARD_S) : totalS;
    const card = (text: string, size: number, maxLines: number, startS: number, top: (h: number) => number) => block(text, { size, maxLines, startS, endS: endS + 1, gapS: 0, top })!;
    return {
      totalS: endS, segments: segments.map(cropToZoom), assets, counters: [], flashes: [], musicFromS, watermark: opts.watermark,
      ...(name ? { endCard: { startS: totalS }, nameTag: card(name, 165, 3, totalS, (h) => 900 - h) } : {}),
      lines: name ? [card("PLAY NOW", 112, 1, totalS, (h) => END_BUTTON.y + (END_BUTTON.h - h) / 2), card("on Roblox", 66, 1, totalS, () => END_BUTTON.y + END_BUTTON.h + 64)] : [],
      sfx: sfxOf(name ? [...effects, { id: "pop", atS: totalS }] : effects, assets, endS),
      plain: recipe.style === "talk" ? planTalk(recipe, segments.map((s) => s.startS), totalS, assets, clips) : planPlain(recipe, segments.map((s) => s.startS), totalS, assets),
    };
  }

  // Huge while the first shot grabs the viewer, then small so late viewers still get it.
  const lines = storyLines(recipe, segments, at, totalS), first = lines[0];
  // A line in the band takes the hook's place. One that comes too early for that stays in the middle, and the hook stays until it can be read.
  const room = !first ? totalS : first.wide && !first.inBand ? Math.max(first.startS, readS(recipe.hookText)) : first.startS;
  const hookEnd = Math.min(clamp(0.5 + recipe.hookText.length / 16, 1.7, 2.6), room);
  const wideHook = mostlyWide(segments, 0, hookEnd);
  const makeHook = (size: number) => block(recipe.hookText, { size, maxLines: 3, accent: GOLD, startS: 0, endS: hookEnd, gapS: 0, top: () => HOOK_Y });
  const hook = wideHook ? fitBand(makeHook, 122) : makeHook(122);
  const tagStart = Math.max(0, totalS - TAG_S), tagLow = lines.some((l) => l.inBand && l.endS > tagStart);
  const name = printable(recipe.ending.nameTag);
  // A fallback premise can be the game name itself; then a second copy says nothing new.
  const showTag = name && name.toLowerCase() !== printable(recipe.hookText).toLowerCase();
  const counters = (recipe.counters ?? []).flatMap((c): Counter[] => {
    const startS = at(c.atS), endS = Math.min(at(c.atS + c.durS), totalS);
    if (endS - startS < 0.5) return [];
    const unit = printable(c.unit), full = `${Math.max(c.from, c.to)}${unit && ` ${unit}`}`;
    const size = Math.floor(Math.min(190, ((SAFE.right - SAFE.left - 40) * 1000) / textWidth(full, 1000)));
    const y = COUNTER_Y + Math.round(size * 0.35);
    return [{ cx: CENTER_X, y, size, from: c.from, to: c.to, unit, startS, endS, label: block(c.label, { size: 58, maxLines: 1, startS, endS, top: () => y + 34 })?.words.length ? { text: printable(c.label), cx: CENTER_X, y: y + 75, size: 58, w: textWidth(printable(c.label), 58), color: WHITE, atS: startS } : undefined }];
  });
  return {
    totalS, segments, assets, counters, musicFromS,
    hook,
    lines: lines.map(({ words, startS, endS }) => ({ words, startS, endS })),
    nameTag: showTag ? block(name, { size: 88, maxLines: 2, color: GOLD, startS: tagStart, endS: totalS + 1, gapS: 0, top: (h) => (tagLow ? LOW_TAG_BOTTOM - 88 * (0.25 + STROKE) - h : PREMISE_Y) }) : undefined,
    flashes: effects.filter((e) => e.id === "boom" || e.id === "hit").map((e) => e.atS),
    sfx: sfxOf(effects, assets, totalS),
    musicDipAtS: recipe.music.dipAtS === undefined ? undefined : at(recipe.music.dipAtS),
    watermark: opts.watermark,
  };
}
