import { z } from "zod";
import { isDemo } from "@/lib/env";
import { enqueue } from "@/lib/server/hooks";
import { desktopRoute, fail, unavailable } from "@/lib/server/guard";
import { completeMultipart, deleteObject, headSize, r2Configured } from "@/lib/server/r2";
import { parseUploadKey, UUID_RE } from "@/lib/server/uploads";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const POST = desktopRoute({
  schema: z.object({
    key: z.string().max(200),
    uploadId: z.string().min(1).max(512),
    parts: z.array(z.object({ partNumber: z.number().int().min(1).max(100), etag: z.string().min(1).max(200) })).min(1).max(100),
    // Clips only: the moment this clip becomes, `last` is accepted but unused: POST /api/videos/recipe starts the trial render now.
    clip: z.object({ id: z.string().regex(UUID_RE), startS: z.number().min(0), endS: z.number().positive(), last: z.boolean().optional() }).optional(),
    bytes: z.number().int().positive().optional(),
  }),
  limit: "uploadUrl",
  device: true,
  handler: async ({ body, dev }) => {
    const userId = dev!.userId;
    const k = parseUploadKey(body.key);
    if (!k || k.userId !== userId) return fail(400, "Bad upload key");
    if (k.kind === "clip" && !body.clip) return fail(400, "Clip details missing");
    if (isDemo) return Response.json({ ok: true, demo: true });

    const db = createAdminSupabase();
    if (!db || !r2Configured()) return unavailable();
    const { data: v } = await db.from("videos").select("id, status, bytes, is_trial, master_key").eq("id", k.videoId).eq("user_id", userId).maybeSingle();
    if (!v) return fail(404, "Video not found");
    if (v.status !== "uploading") return fail(409, "No upload in progress");
    const declared = k.kind === "final" ? v.bytes : (body.bytes ?? null);
    if (k.kind === "final" && v.master_key !== body.key) return fail(409, "Upload key mismatch");
    if (declared === null) return fail(400, "Size missing");

    await completeMultipart(body.key, body.uploadId, body.parts);
    const real = await headSize(body.key);
    if (real !== Number(declared)) {
      await deleteObject(body.key);
      await db.rpc("add_upload_strike", { p_user: userId });
      await db.from("audit_log").insert({ user_id: userId, action: "upload_size_mismatch", meta: { videoId: k.videoId, declared, real } });
      return fail(422, "Uploaded size does not match");
    }

    if (k.kind === "final") {
      await db.from("videos").update({ status: "validating", updated_at: new Date().toISOString() }).eq("id", k.videoId);
      await enqueue("validate-upload", { videoId: k.videoId });
      return Response.json({ ok: true });
    }
    const clip = body.clip!;
    if (clip.endS <= clip.startS) return fail(400, "Bad clip range");
    const { error } = await db.from("moments").insert({ id: clip.id, video_id: k.videoId, user_id: userId, clip_key: body.key, start_s: clip.startS, end_s: clip.endS });
    if (error && error.code !== "23505") throw new Error(`moments insert: ${error.message}`);
    return Response.json({ ok: true });
  },
});
