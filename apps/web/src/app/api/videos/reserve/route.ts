import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isDemo } from "@/lib/env";
import { LIMITS } from "@bloxreel/shared";
import { hashId } from "@/lib/api";
import { desktopRoute, fail, killSwitch, unavailable } from "@/lib/server/guard";
import { UUID_RE } from "@/lib/server/uploads";
import { GAME_LIMIT, mayFilm, overStorage, STORAGE_FULL } from "@/lib/server/plan";
import { maybeClaimTrial, reserveVideo } from "@/lib/server/videos";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const POST = desktopRoute({
  schema: z.object({ gameId: z.string().regex(UUID_RE), kind: z.literal("real").optional() }),
  limit: "batchStart",
  device: true,
  handler: async ({ body, dev, ip }) => {
    if ((await killSwitch()) === "batches") return fail(503, "Video making is paused for a moment");
    if (isDemo) return Response.json({ videoId: randomUUID(), isTrial: false });
    const db = createAdminSupabase();
    if (!db) return unavailable();
    if (!(await mayFilm(db, dev!.userId, body.gameId))) return fail(403, GAME_LIMIT); // before the claim: a game that cannot film must not use it up
    // Room for one full-size video, so nobody films what cannot be uploaded.
    if (await overStorage(db, dev!.userId, LIMITS.maxVideoBytes)) return fail(413, STORAGE_FULL);
    await maybeClaimTrial(db, { userId: dev!.userId, deviceId: dev!.deviceId, gameId: body.gameId, ip, hash: hashId });
    const r = await reserveVideo(db, dev!.userId, body.gameId);
    return r.ok ? Response.json({ videoId: r.videoId, isTrial: r.isTrial }) : fail(r.status, r.reason);
  },
});
