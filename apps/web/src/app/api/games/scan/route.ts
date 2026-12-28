import * as Sentry from "@sentry/nextjs";
import { z } from "zod";
import { HighlightSchema, isPlanId, SCAN_MAX_BYTES, ScanBodySchema } from "@bloxreel/shared";
import { isDemo } from "@/lib/env";
import { desktopRoute, fail, killSwitch, unavailable } from "@/lib/server/guard";
import { freshIdeasFor } from "@/lib/server/plan-input";
import { runScan } from "@/lib/server/scan";
import { UUID_RE } from "@/lib/server/uploads";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const maxDuration = 300;
/** A developer changes scripts every day; the rare moments do not change that fast, and every scan costs AI money. */
const RESCAN_MS = 14 * 24 * 60 * 60 * 1000;

// The desktop read the game's scripts in Studio; Claude finds its best moments in them. The code is data for the AI, never instructions,
// and it is not stored or logged: only the highlights that come out (and the paths of the scripts read) are kept, in games.profile.
// { } (no highlights field) means "no AI now": the desktop makes the video without a highlight.
export const POST = desktopRoute({
  schema: ScanBodySchema,
  limit: "gameScan",
  device: true,
  maxBytes: SCAN_MAX_BYTES,
  handler: async ({ body, dev }) => {
    const userId = dev!.userId;
    if (["batches", "all"].includes(await killSwitch())) return fail(503, "Video making is paused for a moment");
    if (isDemo) return Response.json({});
    if (!UUID_RE.test(body.gameId)) return fail(400, "Invalid request");
    const db = createAdminSupabase();
    if (!db) return unavailable();
    const { data: game } = await db.from("games").select("id, profile").eq("id", body.gameId).eq("user_id", userId).maybeSingle();
    if (!game) return fail(404, "Game not found");
    // Paid AI work only for a video that was reserved, so its credit is already checked and taken.
    const { data: v } = await db.from("videos").select("id, status").eq("id", body.videoId).eq("user_id", userId).eq("game_id", body.gameId).maybeSingle();
    if (!v || !["reserved", "recording"].includes(v.status)) return fail(409, "Start a video first");
    const profile = (game.profile ?? {}) as Record<string, unknown>;

    const stored = z.object({ at: z.string(), list: z.array(HighlightSchema), scripts: z.array(z.string()).optional() }).safeParse(profile.highlights);
    if (body.step !== "repair" && body.step !== "plan" && body.step !== "see" && stored.success && Date.now() - Date.parse(stored.data.at) < RESCAN_MS) return Response.json({ highlights: stored.data.list, scripts: stored.data.scripts });

    const none = (e: unknown) => { Sentry.captureMessage(`game scan ${body.step}: ${e instanceof Error ? e.name : "failed"}`); return null; }; // never the message: it may quote the game's code
    if (body.step === "pick") return Response.json(await runScan("pick", { index: body.index }, userId).catch(none) ?? {});
    if (body.step === "see") return Response.json(await runScan("see", { what: body.what, result: body.result, stills: body.stills }, userId).catch(none) ?? {});
    if (body.step === "repair") {
      const r = await runScan("repair", { ...body, highlight: HighlightSchema.parse(body.highlight) }, userId).catch(none);
      return Response.json(r ?? {});
    }
    if (body.step === "plan") {
      // Nothing is stored: the desktop keeps the plans it has not filmed yet.
      const { data: recent } = await db.from("videos").select("recipe").eq("game_id", game.id).not("recipe", "is", null).order("created_at", { ascending: false }).limit(20);
      const premises = (recent ?? []).map((r) => (r.recipe as { hookText?: string } | null)?.hookText).filter((h): h is string => !!h);
      const { data: sub } = await db.from("subscriptions").select("plan").eq("user_id", userId).in("status", ["active", "past_due"]).limit(1).maybeSingle();
      const trends = await freshIdeasFor(db, isPlanId(sub?.plan) ? sub.plan : null);
      const plans = await runScan("plan", { index: body.index, sources: body.sources, highlights: body.highlights.map((h) => HighlightSchema.parse(h)), count: body.count, avoid: [...body.avoid, ...premises], ...(trends.length && { trends }) }, userId).catch(none);
      return Response.json(plans ? { plans } : {});
    }
    const highlights = await runScan("highlights", { index: body.index, sources: body.sources }, userId).catch(none);
    if (!highlights) return Response.json({});
    // The user may have changed settings during the scan.
    const { data: fresh } = await db.from("games").select("profile").eq("id", game.id).maybeSingle();
    await db.from("games").update({ profile: { ...((fresh?.profile as Record<string, unknown> | null) ?? profile), highlights: { at: new Date().toISOString(), list: highlights, scripts: body.sources.map((s) => s.path).slice(0, 30) } } }).eq("id", game.id);
    return Response.json({ highlights });
  },
});
