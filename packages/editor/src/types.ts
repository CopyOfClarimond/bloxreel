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
export type Assets = { fontPath: string; musicPath?: string; sfxDir?: string;
  /** Only for recipes with a style. */
  captionFontPath?: string; emojiDir?: string; bubbleDir?: string;
  /** Only for talk videos: the comic letters, and the tag and arrows. */
  comicFontPath?: string; talkDir?: string;
  /** The recorded voice, one entry per recipe.voice line; undefined for a line without a recording. In a talk video all lines are one file, and words says when each one is heard in its line. */
  voice?: ({ path: string; durS: number; words?: { from: number; to: number }[] } | undefined)[];
};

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
  /** Source pixels shown: 9:16 for fill, 5:4 for wide. */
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

/** One line of plain caption text, centred on cx, baseline y, on the 1080x1920 frame. */
export type CaptionLine = { text: string; cx: number; y: number; size: number; color: string; outline: number; startS: number; endS: number;
  font?: "black" | "comic"; /** Pixels the black copy behind it sits lower. */ shadow?: number; pop?: boolean };
/** A picture on top: an emoji or a part of a chat bubble. x, y is its top left corner. */
export type Overlay = { path: string; x: number; y: number; w: number; h: number; startS: number; endS: number; bob?: boolean; flip?: boolean };

export type EditPlan = {
  /** Set for recipes with a style: no zooms, no shakes, no colour grade. It has to look like a player's own clip. */
  plain?: { captions: CaptionLine[]; overlays: Overlay[]; voice: { path: string; atS: number }[];
    /** Set for talk videos. whip = the picture smears sideways at every cut. */
    talk?: { whip: boolean; /** The owner's "game sound" tweak. */ gameDb?: number };
    /** Still pictures out of a recording, in a black frame. */
    cards?: { path: string; atS: number; crop: Rect; x: number; y: number; size: number; startS: number; endS: number }[];
    /** The label that slowly uncovers the game's name; whole at fullS. */
    tag?: Rect & { label: string; name: string; size: number; dir: string; startS: number; endS: number; fullS: number };
  };
  totalS: number;
  segments: Segment[];
  /** The flat last screen: game name (nameTag) and a play button. It starts where the shots end. */
  endCard?: { startS: number };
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
