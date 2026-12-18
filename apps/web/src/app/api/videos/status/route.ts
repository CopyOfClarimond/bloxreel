import { z } from "zod";
import { isDemo } from "@/lib/env";
import { desktopRoute, fail, unavailable } from "@/lib/server/guard";
import { signedGetUrl } from "@/lib/server/r2";
import { UUID_RE } from "@/lib/server/uploads";
import { plainVideoError, watchKey } from "@/lib/server/videos";
import { createAdminSupabase } from "@/lib/supabase/admin";

// The desktop polls this while the server renders the free video. It only ever hands out the watermarked preview, never a master.
export const POST = desktopRoute({
  schema: z.object({ videoId: z.string().regex(UUID_RE) }),
  limit: "api",
  device: true,
  handler: async ({ body, dev }) => {
    if (isDemo) return Response.json({ status: "ready", error: null, isTrial: true, previewUrl: null });
    const db = createAdminSupabase();
    if (!db) return unavailable();
    const { data: v, error } = await db.from("videos").select("status, error, is_trial, master_key, preview_key").eq("id", body.videoId).eq("user_id", dev!.userId).maybeSingle();
    if (error) throw new Error(`video status: ${error.message}`);
    if (!v) return fail(404, "Video not found");
    const key = v.is_trial && ["ready", "awaiting_approval"].includes(v.status) ? watchKey(v) : null;
    return Response.json({ status: v.status, error: plainVideoError(v), isTrial: v.is_trial, previewUrl: key ? await signedGetUrl(key) : null });
  },
});
