import { z } from "zod";
import { FORMAT_IDS } from "./formats";
import { VIDEO_TYPES } from "./status";

export const MomentRefSchema = z
  .object({ clipId: z.string(), startS: z.number().min(0), endS: z.number() })
  .refine((m) => m.endS > m.startS, { message: "endS must be after startS" })
  .refine((m) => m.endS - m.startS <= 8, { message: "shot longer than 8 s" });
export type MomentRef = z.infer<typeof MomentRefSchema>;

export const RecipeSchema = z.object({
  version: z.literal(1),
  format: z.enum(FORMAT_IDS),
  hookId: z.string(),
  hookText: z.string().max(80),
  videoType: z.enum(VIDEO_TYPES),
  lengthS: z.number().int().min(15).max(45),
  shots: z.array(MomentRefSchema).min(1).max(20),
  captions: z.array(z.object({ text: z.string().max(24), atS: z.number() })).max(40),
  music: z.object({ trackId: z.string(), energy: z.enum(["low", "mid", "high"]) }),
  endCard: z.object({ gameName: z.string().max(60), cta: z.string().max(40) }),
  experimental: z.boolean(),
  language: z.literal("en"),
});
export type Recipe = z.infer<typeof RecipeSchema>;

/** Throws a ZodError on any invalid recipe. */
export function parseRecipe(json: unknown): Recipe {
  return RecipeSchema.parse(json);
}
