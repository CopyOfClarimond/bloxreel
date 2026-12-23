import { randomUUID } from "node:crypto";
import * as Sentry from "@sentry/nextjs";
import { z } from "zod";
import { isDemo } from "@/lib/env";
import { desktopRoute, fail, killSwitch, unavailable } from "@/lib/server/guard";
import { enqueue, runBrain } from "@/lib/server/hooks";
import { fallbackRecipe, fetchGameInfo, pickTrack, rankLessons, type MomentRow } from "@/lib/server/recipe";
import { UUID_RE } from "@/lib/server/uploads";
import { speak, voiceFor } from "@/lib/server/voice";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { AI_CAPS_USD, FilmedPlanSchema, isPlanId, type Look, type MomentSignal, type Recipe } from "@bloxreel/shared";

async function outOfAi(db: NonNullable<ReturnType<typeof createAdminSupabase>>, userId: string): Promise<boolean> {
  const { data, error } = await db.rpc("ai_left", { p_user: userId, p_caps: AI_CAPS_USD });
  return !error && data != null && Number(data) <= 0.02; // unknown = keep the refund
}

/** The story is written and criticised here: up to four AI calls, 240 s at most (packages/brain story.ts). */
export const maxDuration = 300;

const OPEN = ["reserved", "recording", "uploading"];
const MAX_JPEG_BYTES = 150 * 1024;
const Id = z.string().regex(UUID_RE);
// "/9j/" is the base64 of FF D8 FF, the first bytes of every JPEG.
const Jpeg = z.string().max(Math.ceil(MAX_JPEG_BYTES / 3) * 4).regex(/^\/9j\/[A-Za-z0-9+/]+={0,2}$/).refine((s) => s.length % 4 === 0);
const Value = z.union([z.string().max(40), z.number().finite()]).transform(String);

// Call once after every clip is uploaded. Plans the edit on the server (the client never sends prompts), stores videos.recipe,
// and for a free (trial) video starts the server render. Idempotent: a second call returns the saved recipe.
export const POST = desktopRoute({
  schema: z.object({
    videoId: Id,
    clipIds: z.array(Id).max(20).optional(),
    // Both come from the user's PC: shown to the AI as data, and only for this user's own video.
    frames: z.array(z.object({ momentId: Id, jpegs: z.array(Jpeg).min(1).max(3) })).max(12).optional(),
    facts: z.object({
      stats: z.array(z.object({ name: z.string().max(40), from: Value, to: Value })).max(40),
      seconds: z.number().min(0).max(3600),
    }).optional(),
    plan: FilmedPlanSchema.optional(),
  }),
  limit: "batchStart",
  device: true,
  maxBytes: 3.5 * 1024 * 1024,
  handler: async ({ body, dev }) => {
    if (["batches", "all"].includes(await killSwitch())) return fail(503, "Video making is paused for a moment");
    const userId = dev!.userId;

    if (isDemo) {
      // Demo has no database: the clip ids the desktop sends (or one made up) become 6 s clips.
      const ids = body.clipIds?.length ? body.clipIds : [randomUUID()];
      const recipe = fallbackRecipe(ids.map((id) => ({ id, start_s: 0, end_s: 6, heuristic_score: 0 })), "Demo game");
      recipe.music.trackId = pickTrack("hype");
      return Response.json({ recipe, isTrial: false });
    }
    const db = createAdminSupabase();
    if (!db) return unavailable();

    const { data: v } = await db.from("videos").select("id, status, recipe, is_trial, has_ai, game_id, type").eq("id", body.videoId).eq("user_id", userId).maybeSingle();
    if (!v) return fail(404, "Video not found");
    // The PC of a free video renders nothing, so it gets no sound either.
    const answer = async (recipe: unknown, isTrial: boolean) => Response.json({ recipe, isTrial, ...(!isTrial && { voice: await voiceFor(recipe as Recipe, userId, v.id) }) });
    if (v.recipe) return answer(v.recipe, v.is_trial);
    if (!OPEN.includes(v.status)) return fail(409, "Video is not recording");

    const { data: rows } = await db.from("moments").select("id, start_s, end_s, heuristic_score, signals, note").eq("video_id", v.id);
    const moments = (rows ?? []) as (MomentRow & { signals: string[] })[];
    if (!moments.length) return fail(409, "Upload the clips first");
    const frames = body.frames ?? [];
    const known = new Set(moments.map((m) => m.id));
    if (frames.some((f) => !known.has(f.momentId))) return fail(400, "Invalid request");
    // The desktop lists the frames in playing order; the table has no order of its own.
    const order = new Map(frames.map((f, i) => [f.momentId, i]));
    if (moments.every((m) => order.has(m.id))) moments.sort((a, b) => order.get(a.id)! - order.get(b.id)!);

    const [{ data: game }, { data: lessons }, { data: recent }, { data: sub }] = await Promise.all([
      db.from("games").select("name, profile, universe_id").eq("id", v.game_id).maybeSingle(),
      db.from("lessons").select("text, evidence, confidence, weight").eq("game_id", v.game_id).is("retired_at", null).order("confidence", { ascending: false }).limit(50),
      db.from("videos").select("recipe").eq("game_id", v.game_id).not("recipe", "is", null).order("created_at", { ascending: false }).limit(20),
      db.from("subscriptions").select("plan").eq("user_id", userId).in("status", ["active", "past_due"]).limit(1).maybeSingle(),
    ]);
    const gameName = game?.name ?? "Your game";
    let profile = (game?.profile ?? {}) as Record<string, unknown>;
    if (game?.universe_id && !profile.description && !profile.genre) {
      const info = await fetchGameInfo(game.universe_id);
      if (info) {
        profile = { ...profile, description: info.description, genre: info.genre, robloxName: info.name };
        await db.from("games").update({ profile }).eq("id", v.game_id);
      }
    }
    const text = (k: string) => (typeof profile[k] === "string" ? (profile[k] as string).slice(0, 1000) : "");
    const list = (k: string) => (Array.isArray(profile[k]) ? (profile[k] as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 20) : []);
    const videoType = v.type as "gameplay_highlight" | "progression" | "ai_hook";
    const stats = (body.facts?.stats ?? []).slice(0, 20);

    const recentPremises = (recent ?? []).map((r) => (r.recipe as { hookText?: string } | null)?.hookText).filter((h): h is string => !!h);
    let noBudget = false;
    const planned = await runBrain("plan", {
      game: { name: gameName, genre: text("genre"), description: text("description"), mechanics: list("mechanics"), currencies: list("currencies"), rarityWords: list("rarityWords") },
      lessons: rankLessons(lessons ?? []),
      recentPremises,
      recentLooks: (recent ?? []).map((r) => (r.recipe as { look?: Look } | null)?.look).filter((l): l is Look => !!l).reverse(),
      plan: isPlanId(sub?.plan) ? sub.plan : "cheap",
      videoType,
      moments: moments.map((m) => ({ id: m.id, clipId: m.id, startS: m.start_s, endS: m.end_s, signals: (m.signals ?? []) as MomentSignal[], score: m.heuristic_score ?? undefined, note: m.note ?? undefined })),
      facts: body.facts && { stats, seconds: body.facts.seconds },
      frames,
      storyPlan: body.plan,
    }, userId, v.id, () => { noBudget = true; }).catch((e) => {
      if ((e as { kind?: string }).kind === "budget") noBudget = true;
      Sentry.captureException(e);
      return null; // brain down: plain fact edit instead of a 500
    });
    // Filmed for a story: a plain fact edit of it is not worth a credit. The desktop refunds. Not when the month's AI money is the
    // reason (the day's or the video's cap is not): then nobody gets a story this month, and the plain edit is what there is.
    if (!planned && body.plan && !(noBudget && (await outOfAi(db, userId)))) return fail(422, "We could not make a good story from this recording. Your video credit is back, so please try again.");
    const recipe = planned ?? fallbackRecipe(moments, gameName, videoType, stats, recentPremises);
    // The server picks the track from the game's music vibe; the brain always says "auto".
    if (recipe.style === "talk") Object.assign(recipe, await speak(recipe, userId, v.id));
    recipe.music.trackId = pickTrack((profile.contentSettings as { music?: string } | undefined)?.music);

    // Only the first writer wins; a racing call returns what was saved. Recipe and status go in one write, only while
    // the video is still open: a refund during the AI step must win.
    const { data: saved, error: saveError } = await db.from("videos")
      .update({ recipe, updated_at: new Date().toISOString(), ...(v.is_trial && { status: "validating" }) })
      .eq("id", v.id).is("recipe", null).in("status", OPEN).select("id");
    if (saveError) throw new Error(`recipe save: ${saveError.message}`);
    if (!saved?.length) {
      const { data: cur } = await db.from("videos").select("recipe, is_trial").eq("id", v.id).maybeSingle();
      if (!cur?.recipe) return fail(409, "Video is not recording");
      return answer(cur.recipe, cur.is_trial);
    }
    if (v.is_trial) {
      try {
        await enqueue("render-trial", { videoId: v.id });
      } catch (e) {
        // Nothing would ever render it: end it now and give the free credit back, instead of two hours of "validating".
        Sentry.captureException(e);
        const { error } = await db.rpc("close_video", { p_video: v.id, p_from: ["validating"], p_to: "failed", p_error: "render could not start", p_cap: null });
        if (error) Sentry.captureMessage(`close_video failed: ${error.message}`);
        return fail(502, "We could not start making your video. Your video credit is back, so please try again.");
      }
    }
    return answer(recipe, v.is_trial);
  },
});
