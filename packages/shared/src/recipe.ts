import { z } from "zod";
import { FORMAT_IDS } from "./formats";
import { badWords } from "./guard";
import { VIDEO_TYPES } from "./status";
import { TweaksSchema } from "./wishes";

/** Shown length of a finished video, in seconds. */
export const STORY_SECONDS = { min: 12, max: 35 } as const;
export const PREMISE_MAX = 40;
export const LINE_MAX = 42;
/** What we write today: big text needs short lines. LINE_MAX only has to accept older saved recipes. */
export const LINE_TARGET = 30;

const unit = z.number().min(0).max(1);
export const ShotSchema = z
  .object({
    clipId: z.string(),
    startS: z.number().min(0),
    endS: z.number(),
    speed: z.union([z.literal(0.5), z.literal(1), z.literal(1.5), z.literal(2), z.literal(3)]).default(1),
    /** fill = 9:16 crop around the focus point (the normal one); wide = 5:4 crop over a blurred copy, for the game's own camera and for signs that do not fit. */
    frame: z.enum(["fill", "wide"]),
    /** Over 1.6 only to show one thing on a menu page. */
    focus: z.object({ x: unit, y: unit, zoom: z.number().min(1).max(2.4) }).optional(),
    freezeEndS: unit.optional(),
  })
  .refine((m) => m.endS > m.startS, { message: "endS must be after startS" });
export type Shot = z.infer<typeof ShotSchema>;

export const LINE_ROLES = ["goal", "attempt", "obstacle", "turn", "result", "after"] as const;
export type LineRole = (typeof LINE_ROLES)[number];
export const SFX_IDS = ["tick", "pop", "whoosh", "ding", "level", "bonk", "thud", "fail", "hit", "boom", "riser"] as const;
export type SfxId = (typeof SFX_IDS)[number];

/**
 * How a video is told. No style = the older silent story with big texts.
 * clip: one shot, hardly cut, one plain caption, the game's own sound.
 * voice: a deadpan voice over the game, its words on screen.
 * skit: the character talks, in chat bubbles and with a voice.
 * talk: somebody tells about the game, every few words with their own picture.
 */
export const STYLES = ["clip", "voice", "skit", "talk"] as const;
export type Style = (typeof STYLES)[number];
/** How a talk video looks: punch = big capitals, the spoken word lights up; reveal = a tag slowly uncovers the game's name; comic = a title, then one word at a time. */
export const LOOKS = ["punch", "reveal", "comic"] as const;
export type Look = (typeof LOOKS)[number];
/** How a talk video is built; never the same one twice in a row (friend excepted). */
export const SHAPES = ["friend", "rule", "missed", "ranking", "whatif", "mistake", "legend"] as const;
export type Shape = (typeof SHAPES)[number];
/** Words a second of a talk video, before the real voice is measured. */
export const TALK_WPS = 3.9;
/** The caption of a clip is read once, like a post, so it may be longer than a premise. */
export const CAPTION_MAX = 80;
/** The emoji we ship pictures for (assets/emoji): ffmpeg cannot draw colour emoji. */
export const EMOJI = ["💀", "😭", "😂", "🔥", "🙏", "🥀", "😱", "🗿", "👋", "👀", "😐", "😳", "🥶", "🤡", "💅", "🤓", "🥴", "🤠", "🤧", "😢", "😡", "😎", "🤯", "😈", "👻", "👑", "💥", "🚶", "🧍", "🤣", "😅", "🥲", "❤", "💔"] as const;
export const SAY_MAX = 110;
/** How far a shot may run past its clip: the editor allows this much, so the writer's check does too. */
export const BEAT_SLACK_S = 0.25;
/** What is written for the eye, as it should be said. */
export const sayable = (text: string) =>
  text.replace(/\p{Extended_Pictographic}\uFE0F?/gu, "").replace(/\b(\d+)\s*\/\s*([\d,]+)/g, "$1 in $2").replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/(^|\s)\+(\d)/g, "$1plus $2").replace(/\s+/g, " ").trim();

/** Seconds the voice needs for a text, a little generous. The voice is then fitted into the time a line really has. */
export const sayS = (text: string) => 0.25 + text.trim().split(/\s+/).length / 3 + (text.match(/[.,?!…]+(?=\s)/g)?.length ?? 0) * 0.2;

export const SpokenSchema = z.object({ durS: z.number().positive().max(60), words: z.array(z.object({ from: z.number().min(0).max(60), to: z.number().min(0).max(60) })).max(60) });
export type Spoken = z.infer<typeof SpokenSchema>;

const time = z.number().min(0).max(STORY_SECONDS.max);
const count = z.number().int().min(0).max(9_999_999);
const evidence = z.array(z.string().max(200)).max(8);

/** Seconds a shot is on screen after speed and freeze. */
export const shownS = (s: Pick<Shot, "startS" | "endS" | "speed" | "freezeEndS">) => (s.endS - s.startS) / s.speed + (s.freezeEndS ?? 0);

/** Seconds a viewer needs to read a text while also watching the action. */
export const readS = (text: string) => Math.max(1.2, 0.4 + text.length / 15);

export const RecipeSchema = z
  .object({
    version: z.literal(2),
    format: z.enum(FORMAT_IDS),
    /** The premise: on screen for the whole video. */
    hookText: z.string().trim().min(1).max(CAPTION_MAX),
    style: z.enum(STYLES).optional(),
    /** Where the caption of a clip stands. low = when the game writes its own big words at the top. */
    captionAt: z.enum(["top", "low"]).optional(),
    /** Who talks in a skit. */
    speaker: z.enum(["kid", "adult"]).optional(),
    look: z.enum(LOOKS).optional(),
    shape: z.enum(SHAPES).optional(),
    /** What the owner asked to change in how it looks and sounds. */
    tweaks: TweaksSchema.optional(),
    /** talk: the shot whose picture stands behind the title and beside the name. */
    cover: z.number().int().min(0).optional(),
    /** Spoken lines; in a talk video line i belongs to shot i. key = the words that get the loud colour, arrow = where the red arrow points. durS is the room a line has; bubble is the point just above the speaker's head (0-1 on the finished picture). */
    voice: z.array(z.object({
      text: z.string().trim().min(1).max(SAY_MAX), atS: time, durS: z.number().min(0.4).max(10), bubble: z.object({ x: unit, y: unit }).optional(),
      key: z.string().max(SAY_MAX).optional(), arrow: z.object({ x: unit, y: unit }).optional(),
    })).max(30).optional(),
    /** talk on the live service: how long each line really takes, and the seconds of its words. The sound itself is voice/<voiceId>.mp3 beside the video. */
    spoken: z.array(SpokenSchema).max(30).optional(),
    voiceId: z.string().uuid().optional(),
    hookEvidence: evidence,
    videoType: z.enum(VIDEO_TYPES),
    story: z.object({ goal: z.string().max(200), obstacle: z.string().max(200), result: z.string().max(200) }),
    shots: z.array(ShotSchema).min(1).max(30),
    /** Times are seconds on the finished video, not inside a clip. */
    lines: z.array(z.object({
      text: z.string().trim().min(1).max(LINE_MAX), atS: time, durS: z.number().min(0.5).max(8), role: z.enum(LINE_ROLES), evidence,
    })).max(8),
    sfx: z.array(z.object({ atS: time, id: z.enum(SFX_IDS) })).max(24),
    /** Big rolling numbers. The values must have been measured in the game. */
    counters: z.array(z.object({
      label: z.string().trim().max(16), unit: z.string().trim().max(6), from: count, to: count, atS: time, durS: z.number().min(0.8).max(8),
    })).max(3).optional(),
    music: z.object({ trackId: z.string().max(40), energy: z.enum(["low", "mid", "high"]), dipAtS: time.optional() }),
    // The name goes on screen in every video, so it passes the word guard too.
    ending: z.object({ nameTag: z.string().max(60).transform((n) => (badWords(n, n) ? "" : n)) }),
    lengthS: z.number(),
    experimental: z.boolean(),
    language: z.literal("en"),
  })
  .superRefine((r, ctx) => {
    const total = r.shots.reduce((n, s) => n + shownS(s), 0);
    if (total < STORY_SECONDS.min - 0.05 || total > STORY_SECONDS.max + 0.05) {
      ctx.addIssue({ code: "custom", path: ["shots"], message: `shown length ${total.toFixed(1)} s is outside ${STORY_SECONDS.min}-${STORY_SECONDS.max} s` });
    }
    if (!r.style) {
      if (r.hookText.length > PREMISE_MAX) ctx.addIssue({ code: "custom", path: ["hookText"], message: `hookText longer than ${PREMISE_MAX}` });
      r.shots.forEach((s, i) => { if (s.endS - s.startS > 8) ctx.addIssue({ code: "custom", path: ["shots", i], message: "shot longer than 8 s" }); });
    }
    if (Math.abs(total - r.lengthS) > 0.5) ctx.addIssue({ code: "custom", path: ["lengthS"], message: "lengthS does not match the shots" });
  });
export type Recipe = z.infer<typeof RecipeSchema>;

/** Throws a ZodError on any invalid recipe, version 1 included (saved rows are read with a plain recipe.hookText). */
export function parseRecipe(json: unknown): Recipe {
  return RecipeSchema.parse(json);
}
