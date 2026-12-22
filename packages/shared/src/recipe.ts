import { z } from "zod";
import { FORMAT_IDS } from "./formats";
import { VIDEO_TYPES } from "./status";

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
    /** fill = 9:16 crop around the focus point (the normal one); wide = square crop over a blurred copy, for the game's own camera and for signs that do not fit. */
    frame: z.enum(["fill", "wide"]),
    focus: z.object({ x: unit, y: unit, zoom: z.number().min(1).max(1.6) }).optional(),
    freezeEndS: unit.optional(),
  })
  .refine((m) => m.endS > m.startS, { message: "endS must be after startS" })
  .refine((m) => m.endS - m.startS <= 8, { message: "shot longer than 8 s" });
export type Shot = z.infer<typeof ShotSchema>;

export const LINE_ROLES = ["goal", "attempt", "obstacle", "turn", "result", "after"] as const;
export type LineRole = (typeof LINE_ROLES)[number];
export const SFX_IDS = ["tick", "pop", "whoosh", "ding", "level", "bonk", "thud", "fail", "hit", "boom", "riser"] as const;
export type SfxId = (typeof SFX_IDS)[number];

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
    hookText: z.string().trim().min(1).max(PREMISE_MAX),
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
    ending: z.object({ nameTag: z.string().max(60) }),
    lengthS: z.number(),
    experimental: z.boolean(),
    language: z.literal("en"),
  })
  .superRefine((r, ctx) => {
    const total = r.shots.reduce((n, s) => n + shownS(s), 0);
    if (total < STORY_SECONDS.min - 0.05 || total > STORY_SECONDS.max + 0.05) {
      ctx.addIssue({ code: "custom", path: ["shots"], message: `shown length ${total.toFixed(1)} s is outside ${STORY_SECONDS.min}-${STORY_SECONDS.max} s` });
    }
    if (Math.abs(total - r.lengthS) > 0.5) ctx.addIssue({ code: "custom", path: ["lengthS"], message: "lengthS does not match the shots" });
  });
export type Recipe = z.infer<typeof RecipeSchema>;

/** Throws a ZodError on any invalid recipe, version 1 included (saved rows are read with a plain recipe.hookText). */
export function parseRecipe(json: unknown): Recipe {
  return RecipeSchema.parse(json);
}
