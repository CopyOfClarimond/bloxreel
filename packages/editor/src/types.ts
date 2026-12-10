export type ClipInfo = {
  path: string;
  durationS: number;
  width: number;
  height: number;
  fps: number;
  /** Default true. False → silence is generated for this clip's segments. */
  hasAudio?: boolean;
};

export type Assets = { fontPath: string; musicPath?: string; sfxPopPath?: string };

export type PlanOpts = {
  watermark?: { text: string; accountCode: string };
  endCard: true;
};

export type Segment = {
  clipId: string;
  path: string;
  hasAudio: boolean;
  inS: number;
  outS: number;
  speed: number;
  /** Timeline position and length after speed. */
  startS: number;
  durS: number;
};

export type CaptionEvent = { text: string; startS: number; endS: number };

/** localS is relative to the segment start (after speed), so ffmpeg can punch per segment. */
export type Punch = { atS: number; segIdx: number; localS: number };

export type EditPlan = {
  totalS: number;
  segments: Segment[];
  captions: CaptionEvent[];
  punches: Punch[];
  endCard: { startS: number; endS: number; gameName: string; cta: string };
  assets: Assets;
  watermark?: { text: string; accountCode: string };
};

export type Profile = "master" | "preview";
