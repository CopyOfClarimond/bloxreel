import type { SfxId } from "@bloxreel/shared";

export type ClipInfo = {
  path: string;
  durationS: number;
  width: number;
  height: number;
  fps: number;
  /** Default true. False → silence is generated for this clip's segments. */
  hasAudio?: boolean;
};

/** sfxDir holds one .wav per SfxId. render() skips missing files; a caller of buildFfmpegArgs must have them all. */
export type Assets = { fontPath: string; musicPath?: string; sfxDir?: string };

export type PlanOpts = { watermark?: { text: string; accountCode: string } };

export type Rect = { x: number; y: number; w: number; h: number };

export type Segment = {
  clipId: string;
  path: string;
  hasAudio: boolean;
  inS: number;
  outS: number;
  speed: number;
  /** Timeline position and length after speed and freeze, on whole frames. */
  startS: number;
  durS: number;
  frame: "fill" | "wide";
  /** Source pixels shown: 9:16 for fill, square for wide. */
  crop: Rect;
  /** 9:16 source crop for the blurred backdrop of a wide shot. */
  backdrop?: Rect;
  /** Smooth push-in to a point (0-1 inside crop). to = 1 for none. */
  zoom: { to: number; x: number; y: number };
  /** Hits inside this shot: zoom punch and shake. atS counts from the start of the shot. */
  hits: { atS: number; power: number }[];
};

/** One word. cx is its centre, y its baseline, on the 1080x1920 frame. w is its width with the outline. */
export type Word = { text: string; cx: number; y: number; size: number; w: number; color: string; atS: number };
export type TextBlock = { words: Word[]; startS: number; endS: number };
export type Counter = { cx: number; y: number; size: number; from: number; to: number; unit: string; label?: Word; startS: number; endS: number };

export type EditPlan = {
  totalS: number;
  segments: Segment[];
  /** The premise, huge over the first shot only (no boxed copy at the top after it: owner 2026-12-18). */
  hook?: TextBlock;
  lines: TextBlock[];
  nameTag?: TextBlock;
  counters: Counter[];
  /** White flash for two frames. */
  flashes: number[];
  /** Second of the music file at which the video starts. */
  musicFromS: number;
  sfx: { atS: number; id: SfxId; path: string }[];
  musicDipAtS?: number;
  assets: Assets;
  watermark?: { text: string; accountCode: string };
};

export type Profile = "master" | "preview";
