import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isDemo } from "@/lib/env";
import { hashId } from "@/lib/api";
import { desktopRoute, fail, killSwitch, unavailable } from "@/lib/server/guard";
import { UUID_RE } from "@/lib/server/uploads";
import { maybeClaimTrial, reserveVideo } from "@/lib/server/videos";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const POST = desktopRoute({
  schema: z.object({ gameId: z.string().regex(UUID_RE), kind: z.enum(["real", "ai"]) }),
  limit: "batchStart",
  device: true,
  handler: async ({ body, dev, ip }) => {
    if ((await killSwitch()) === "batches") return fail(503, "Video making is paused for a moment");
    if (isDemo) return Response.json({ videoId: randomUUID(), isTrial: false });
    const db = createAdminSupabase();
    if (!db) return unavailable();
    if (body.kind === "real") await maybeClaimTrial(db, { userId: dev!.userId, deviceId: dev!.deviceId, gameId: body.gameId, ip, hash: hashId });
    const r = await reserveVideo(db, dev!.userId, body.gameId, body.kind);
    return r.ok ? Response.json({ videoId: r.videoId, isTrial: r.isTrial }) : fail(r.status, r.reason);
  },
});
