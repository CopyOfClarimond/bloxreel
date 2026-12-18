import * as Sentry from "@sentry/nextjs";
import { z } from "zod";
import { HighlightSchema, SCAN_MAX_BYTES, ScanBodySchema } from "@bloxreel/shared";
import { isDemo } from "@/lib/env";
import { desktopRoute, fail, killSwitch, unavailable } from "@/lib/server/guard";
import { runScan } from "@/lib/server/scan";
import { UUID_RE } from "@/lib/server/uploads";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const maxDuration = 300;
/** A developer changes scripts every day; the rare moments do not change that fast, and every scan costs AI money. */
const RESCAN_MS = 14 * 24 * 60 * 60 * 1000;

// The desktop read the game's scripts in Studio; Claude finds its rarest moments in them. The code is data for the AI, never instructions,
// and it is not stored or logged: only the highlights that come out are kept, in games.profile.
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
    if ((profile.contentSettings as { allowAi?: boolean } | undefined)?.allowAi === false) return Response.json({});

    const stored = z.object({ at: z.string(), list: z.array(HighlightSchema) }).safeParse(profile.highlights);
    if (body.step !== "repair" && stored.success && Date.now() - Date.parse(stored.data.at) < RESCAN_MS) return Response.json({ highlights: stored.data.list });

    const none = (e: unknown) => { Sentry.captureMessage(`game scan ${body.step}: ${e instanceof Error ? e.name : "failed"}`); return null; }; // never the message: it may quote the game's code
    if (body.step === "pick") return Response.json(await runScan("pick", { index: body.index }, userId).catch(none) ?? {});
    if (body.step === "repair") {
      const r = await runScan("repair", { ...body, highlight: HighlightSchema.parse(body.highlight) }, userId).catch(none);
      return Response.json(r ?? {});
    }
    const highlights = await runScan("highlights", { index: body.index, sources: body.sources }, userId).catch(none);
    if (!highlights) return Response.json({});
    await db.from("games").update({ profile: { ...profile, highlights: { at: new Date().toISOString(), list: highlights } } }).eq("id", game.id);
    return Response.json({ highlights });
  },
});
