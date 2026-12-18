import { z } from "zod";
import { isDemo } from "@/lib/env";
import { desktopRoute, fail, unavailable } from "@/lib/server/guard";
import { UUID_RE } from "@/lib/server/uploads";
import { refundVideo } from "@/lib/server/videos";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const POST = desktopRoute({
  schema: z.object({ videoId: z.string().regex(UUID_RE) }),
  limit: "api",
  device: true,
  handler: async ({ body, dev }) => {
    if (isDemo) return Response.json({ ok: true });
    const db = createAdminSupabase();
    if (!db) return unavailable();
    const r = await refundVideo(db, dev!.userId, body.videoId);
    if (r === "refunded") return Response.json({ ok: true });
    if (r === "capped") return fail(409, "Daily refund limit reached. You can still finish this video, or try again tomorrow.");
    return r === "not_found" ? fail(404, "Video not found") : fail(409, "Video cannot be refunded");
  },
});
