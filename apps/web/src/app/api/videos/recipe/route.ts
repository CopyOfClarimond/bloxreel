import { randomUUID } from "node:crypto";
import * as Sentry from "@sentry/nextjs";
import { z } from "zod";
import { isDemo } from "@/lib/env";
import { desktopRoute, fail, killSwitch, unavailable } from "@/lib/server/guard";
import { enqueue, runBrain } from "@/lib/server/hooks";
import { fallbackRecipe, pickPlanned, pickTrack, type MomentRow } from "@/lib/server/recipe";
import { UUID_RE } from "@/lib/server/uploads";
import { createAdminSupabase } from "@/lib/supabase/admin";

const OPEN = ["reserved", "recording", "uploading"];

// Call once after every clip is uploaded. Plans the edit on the server (the client never sends prompts), stores videos.recipe,
// and for a free (trial) video starts the server render. Idempotent: a second call returns the saved recipe.
export const POST = desktopRoute({
  schema: z.object({ videoId: z.string().regex(UUID_RE), clipIds: z.array(z.string().regex(UUID_RE)).max(20).optional() }),
  limit: "batchStart",
  device: true,
  handler: async ({ body, dev }) => {
    if (["batches", "all"].includes(await killSwitch())) return fail(503, "Video making is paused for a moment");
    const userId = dev!.userId;

    if (isDemo) {
      // Demo has no database: the clip ids the desktop sends (or one made up) become 6 s shots.
      const ids = body.clipIds?.length ? body.clipIds : [randomUUID()];
      const recipe = fallbackRecipe(ids.map((id) => ({ id, start_s: 0, end_s: 6, heuristic_score: 0 })), "Demo game");
      recipe.music.trackId = pickTrack("hype");
      return Response.json({ recipe, isTrial: false });
    }
    const db = createAdminSupabase();
    if (!db) return unavailable();

    const { data: v } = await db.from("videos").select("id, status, recipe, is_trial, has_ai, game_id, type").eq("id", body.videoId).eq("user_id", userId).maybeSingle();
    if (!v) return fail(404, "Video not found");
    if (v.recipe) return Response.json({ recipe: v.recipe, isTrial: v.is_trial });
    if (!OPEN.includes(v.status)) return fail(409, "Video is not recording");

    const { data: rows } = await db.from("moments").select("id, start_s, end_s, heuristic_score, signals").eq("video_id", v.id);
    const moments = (rows ?? []) as (MomentRow & { signals: string[] })[];
    if (!moments.length) return fail(409, "Upload the clips first");

    const [{ data: game }, { data: lessons }, { data: recent }, { data: sub }] = await Promise.all([
      db.from("games").select("name, profile").eq("id", v.game_id).maybeSingle(),
      db.from("lessons").select("text, evidence, confidence").eq("game_id", v.game_id).is("retired_at", null).limit(20),
      db.from("videos").select("recipe").eq("game_id", v.game_id).not("recipe", "is", null).order("created_at", { ascending: false }).limit(20),
      db.from("subscriptions").select("plan").eq("user_id", userId).in("status", ["active", "past_due"]).limit(1).maybeSingle(),
    ]);
    const gameName = game?.name ?? "Your game";
    const videoType = v.type as "gameplay_highlight" | "progression" | "ai_hook";

    // Brain plan (no key = demo output, which pickPlanned rejects); a brain that returns nothing usable falls back to a plain edit.
    const planned = await runBrain(
      "plan",
      {
        game: { name: gameName, genre: "", description: "", mechanics: [], currencies: [], rarityWords: [], ...((game?.profile as object | null) ?? {}) },
        lessons: (lessons ?? []).map((l) => ({ text: l.text, evidence: JSON.stringify(l.evidence), weight: l.confidence })),
        recentHooks: (recent ?? []).map((r) => (r.recipe as { hookText?: string } | null)?.hookText).filter((h): h is string => !!h),
        count: 1,
        plan: sub?.plan === "pro" ? "pro" : "cheap",
        moments: moments.map((m) => ({ id: m.id, clipId: m.id, startS: m.start_s, endS: m.end_s, signals: m.signals ?? [], score: m.heuristic_score ?? undefined })),
      },
      userId,
      { videoId: v.id },
    ).catch((e) => {
      Sentry.captureException(e);
      return null; // brain down: plain fallback edit instead of a 500
    });
    const recipe = pickPlanned(planned, new Set(moments.map((m) => m.id))) ?? fallbackRecipe(moments, gameName, videoType);
    // The server picks the track from the game's music vibe; the brain always says "auto".
    recipe.music.trackId = pickTrack((game?.profile as { contentSettings?: { music?: string } } | null)?.contentSettings?.music);

    // Only the first writer wins; a racing call returns what was saved.
    const { data: saved } = await db.from("videos").update({ recipe, updated_at: new Date().toISOString() }).eq("id", v.id).is("recipe", null).select("id");
    if (!saved?.length) {
      const { data: cur } = await db.from("videos").select("recipe, is_trial").eq("id", v.id).maybeSingle();
      return Response.json({ recipe: cur?.recipe ?? recipe, isTrial: cur?.is_trial ?? v.is_trial });
    }
    if (v.is_trial) {
      await db.from("videos").update({ status: "validating" }).eq("id", v.id);
      await enqueue("render-trial", { videoId: v.id });
    }
    return Response.json({ recipe, isTrial: v.is_trial });
  },
});
