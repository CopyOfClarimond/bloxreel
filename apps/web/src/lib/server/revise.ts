import "server-only";
import * as Sentry from "@sentry/nextjs";
import { FilmedPlanSchema, scriptOf, type MomentSignal, type Prefs, type Recipe } from "@bloxreel/shared";
import type { createAdminSupabase } from "@/lib/supabase/admin";
import { releaseBudget } from "./budget";
import { enqueue, runBrain } from "./hooks";
import { framesKey, planContext, saveFrames, withTweaks } from "./plan-input";
import { getObject } from "./r2";
import { pickTrack, type MomentRow } from "./recipe";
import { speak } from "./voice";

// The slow half of "make it again, but...": plan the new version from the old one's stills, then queue its render.

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;
type Saved = { frames?: { momentId: string; jpegs: string[] }[]; facts?: { stats: { name: string; from: string; to: string }[]; seconds: number }; plan?: unknown };
export type Version = { userId: string; parentId: string; childId: string; gameId: string; recipe: Recipe; wish: Prefs; /** old moment id -> new */ map: Record<string, string>; /** the AI money booked for it */ holdId?: number };

export async function makeVersion(db: Db, v: Version): Promise<void> {
  try {
    const saved = await getObject(framesKey(v.userId, v.parentId), 3.5 * 1024 * 1024)
      .then((b) => JSON.parse(b.toString()) as Saved)
      .catch((e): Saved => (Sentry.captureException(e), {}));
    const frames = (saved.frames ?? []).flatMap((f) => (v.map[f.momentId] ? [{ momentId: v.map[f.momentId]!, jpegs: f.jpegs }] : []));
    // Saved under the new ids, so the next version finds them the same way.
    if (frames.length) await saveFrames(v.userId, v.childId, { ...saved, frames });

    const { data: rows } = await db.from("moments").select("id, start_s, end_s, heuristic_score, signals, note").eq("video_id", v.childId);
    const moments = (rows ?? []) as (MomentRow & { signals: string[] })[];
    if (!moments.length) throw new Error("no clips");
    const order = new Map(frames.map((f, i) => [f.momentId, i]));
    if (moments.every((m) => order.has(m.id))) moments.sort((a, b) => order.get(a.id)! - order.get(b.id)!);

    const { input, tweaks, music } = await planContext(db, v.userId, v.gameId, v.wish, v.childId);
    if (v.holdId !== undefined) await releaseBudget(db, v.holdId); // from here each step books its own
    const recipe = await runBrain("plan", {
      ...input,
      videoType: "gameplay_highlight",
      moments: moments.map((m) => ({ id: m.id, clipId: m.id, startS: m.start_s, endS: m.end_s, signals: (m.signals ?? []) as MomentSignal[], score: m.heuristic_score ?? undefined, note: m.note ?? undefined })),
      facts: saved.facts,
      frames,
      storyPlan: FilmedPlanSchema.safeParse(saved.plan).data,
      previous: scriptOf(v.recipe),
    }, v.userId, v.childId);
    // No plain edit as a fallback: it would not do what was asked.
    if (!recipe) throw new Error("no new version was written");
    withTweaks(recipe, tweaks);
    if (recipe.style === "talk" && tweaks.voice !== "none") Object.assign(recipe, await speak(recipe, v.userId, v.childId));
    recipe.music.trackId = pickTrack(music);

    const { data: written, error } = await db.from("videos").update({ recipe, updated_at: new Date().toISOString() })
      .eq("id", v.childId).is("recipe", null).eq("status", "validating").select("id");
    if (error) throw new Error(`recipe save: ${error.message}`);
    if (written?.length) await enqueue("render-trial", { videoId: v.childId });
  } catch (e) {
    Sentry.captureException(e);
    if (v.holdId !== undefined) await releaseBudget(db, v.holdId);
    const { error } = await db.rpc("close_video", { p_video: v.childId, p_from: ["validating"], p_to: "failed", p_error: "new version could not be made", p_cap: null });
    if (error) Sentry.captureMessage(`close_video failed: ${error.message}`);
  }
}
