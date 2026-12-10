import type { Recipe } from "@bloxreel/shared";
import { EditError } from "./errors";
import type { Assets, CaptionEvent, ClipInfo, EditPlan, PlanOpts, Punch, Segment } from "./types";

export const MAX_GAP_S = 3;
export const RAMP_SPEED = 1.5;
export const PUNCH_S = 0.25;
const MAX_CAPTION_S = 1.5;
const MIN_CHUNK_S = 0.3;
const END_CARD_S = 2;
const GAP_FILL_S = 2.5;
const EPS = 0.05;

/** Payoff = first and last shot of the recipe; they stay real-time. */
function buildSegments(recipe: Recipe, clips: Record<string, ClipInfo>): Segment[] {
  const segs: Segment[] = [];
  let t = 0;
  recipe.shots.forEach((shot, i) => {
    const clip = clips[shot.clipId];
    if (!clip) throw new EditError("UNKNOWN_CLIP", `shot ${i}: unknown clipId "${shot.clipId}"`);
    if (![clip.durationS, clip.width, clip.height, clip.fps].every((n) => Number.isFinite(n) && n > 0)) {
      throw new EditError("BAD_CLIP_INFO", `clip "${shot.clipId}" has invalid duration/size/fps`);
    }
    if (shot.startS < 0 || shot.endS <= shot.startS || shot.endS > clip.durationS + EPS) {
      throw new EditError("BAD_RANGE", `shot ${i}: ${shot.startS}-${shot.endS} outside clip "${shot.clipId}" (${clip.durationS}s)`);
    }
    const remaining = recipe.lengthS - t;
    if (remaining <= EPS) return;
    const payoff = i === 0 || i === recipe.shots.length - 1;
    const speed = !payoff && shot.endS - shot.startS > MAX_GAP_S ? RAMP_SPEED : 1;
    const durS = Math.min((shot.endS - shot.startS) / speed, remaining);
    segs.push({
      clipId: shot.clipId, path: clip.path, hasAudio: clip.hasAudio !== false,
      inS: shot.startS, outS: shot.startS + durS * speed, speed, startS: t, durS,
    });
    t += durS;
  });
  if (segs.length === 0) throw new EditError("EMPTY", "no usable shots");
  return segs;
}

/** 2–3 words per chunk; each caption lives until the next one (max 1.5 s) and is split evenly. */
function buildCaptions(recipe: Recipe, totalS: number): CaptionEvent[] {
  const sorted = [...recipe.captions].sort((a, b) => a.atS - b.atS);
  const out: CaptionEvent[] = [];
  sorted.forEach((c, i) => {
    if (!Number.isFinite(c.atS) || c.atS < 0) throw new EditError("BAD_CAPTION", `caption "${c.text}" has invalid atS`);
    if (c.atS >= totalS) return;
    const words = c.text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return;
    const n = Math.ceil(words.length / 3);
    const size = Math.ceil(words.length / n);
    const end = Math.min(sorted[i + 1]?.atS ?? Infinity, c.atS + MAX_CAPTION_S, totalS);
    const step = Math.max((end - c.atS) / n, MIN_CHUNK_S);
    for (let k = 0; k < n; k++) {
      const startS = c.atS + k * step;
      if (startS >= totalS) break;
      out.push({ text: words.slice(k * size, (k + 1) * size).join(" "), startS, endS: Math.min(startS + step, totalS) });
    }
  });
  return out;
}

function toPunch(segments: Segment[], atS: number): Punch | undefined {
  const segIdx = segments.findIndex((s) => atS >= s.startS && atS < s.startS + s.durS);
  return segIdx < 0 ? undefined : { atS, segIdx, localS: atS - segments[segIdx]!.startS };
}

/** Times where the viewer sees something change. */
export function changeTimes(plan: EditPlan): number[] {
  return [
    ...plan.segments.map((s) => s.startS),
    ...plan.captions.map((c) => c.startS),
    ...plan.punches.map((p) => p.atS),
    plan.endCard.startS,
  ].sort((a, b) => a - b);
}

export function planEdit(
  recipe: Recipe,
  clips: Record<string, ClipInfo>,
  assets: Assets,
  opts: PlanOpts,
): EditPlan {
  const segments = buildSegments(recipe, clips);
  const last = segments[segments.length - 1]!;
  const totalS = last.startS + last.durS;
  const captions = buildCaptions(recipe, totalS);
  const punches: Punch[] = [];
  for (const c of captions) {
    const p = toPunch(segments, c.startS);
    if (p) punches.push(p);
  }
  const endStart = Math.max(0, totalS - END_CARD_S);
  const plan: EditPlan = {
    totalS, segments, captions, punches, assets,
    endCard: { startS: endStart, endS: totalS, gameName: recipe.endCard.gameName, cta: recipe.endCard.cta },
    watermark: opts.watermark,
  };

  // Fill any stretch longer than MAX_GAP_S without a change with an extra zoom punch.
  const times = [...changeTimes(plan), totalS];
  for (let i = 0; i < times.length - 1; i++) {
    let cur = times[i]!;
    while (times[i + 1]! - cur > MAX_GAP_S) {
      cur += GAP_FILL_S;
      const p = toPunch(segments, cur);
      if (p) punches.push(p);
    }
  }
  punches.sort((a, b) => a.atS - b.atS);
  return plan;
}
