import { z } from "zod";
import { LIMITS } from "@bloxreel/shared";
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
    // Clips only: the moment this clip becomes, POST /api/videos/recipe starts the trial render.
    clip: z.object({
      id: z.string().regex(UUID_RE), startS: z.number().min(0), endS: z.number().positive(),
      // What the desktop saw happen in this clip: the recipe picks and orders shots by it.
      signals: z.array(z.string().max(40)).max(8).optional(), score: z.number().min(0).max(1).optional(), note: z.string().max(300).optional(),
    }).optional(),
    bytes: z.number().int().positive().max(LIMITS.maxVideoBytes).optional(),
  }),
  limit: "uploadUrl",
  device: true,
  handler: async ({ body, dev }) => {
    const userId = dev!.userId;
    const k = parseUploadKey(body.key);
    if (!k || k.userId !== userId) return fail(400, "Bad upload key");
    if (k.kind === "clip" && !body.clip) return fail(400, "Clip details missing");
    if (body.clip && body.clip.endS <= body.clip.startS) return fail(400, "Bad clip range"); // before the file is stored
    if (isDemo) return Response.json({ ok: true, demo: true });

    const db = createAdminSupabase();
    if (!db || !r2Configured()) return unavailable();
    const { data: v, error: readErr } = await db.from("videos").select("id, status, bytes, is_trial, master_key").eq("id", k.videoId).eq("user_id", userId).maybeSingle();
    if (readErr) throw new Error(`videos read: ${readErr.message}`);
    if (!v) return fail(404, "Video not found");
    const validate = () => enqueue("validate-upload", { videoId: k.videoId }, { idempotencyKey: `validate:${body.key}` });
    if (k.kind === "final" && v.status === "validating" && v.master_key === body.key) {
      await validate(); // the first answer got lost, or the job could not be queued: same key, so it runs once
      return Response.json({ ok: true });
    }
    // The first answer got lost and the checks are already done: the video is safe, so the app must not report it as failed.
    if (k.kind === "final" && ["ready", "awaiting_approval", "approved", "posted"].includes(v.status)) return Response.json({ ok: true });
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
      const { data: moved, error } = await db.from("videos").update({ status: "validating", updated_at: new Date().toISOString() }).eq("id", k.videoId).eq("status", "uploading").select("id");
      if (error) throw new Error(`videos update: ${error.message}`);
      if (!moved?.length) return fail(409, "No upload in progress");
      await validate();
      return Response.json({ ok: true });
    }
    const clip = body.clip!;
    const { error } = await db.from("moments").insert({ id: clip.id, video_id: k.videoId, user_id: userId, clip_key: body.key, start_s: clip.startS, end_s: clip.endS, signals: clip.signals ?? [], heuristic_score: clip.score ?? null, note: clip.note ?? null });
    if (error?.code === "23505") {
      // The first answer got lost: fine. The same id for another file: nothing would ever delete that file, so it goes now.
      const { data: had, error: hadError } = await db.from("moments").select("clip_key").eq("id", clip.id).maybeSingle();
      if (hadError) throw new Error(`moments read: ${hadError.message}`);
      if (had?.clip_key !== body.key) {
        await deleteObject(body.key);
        return fail(409, "This clip id is already used");
      }
    } else if (error) throw new Error(`moments insert: ${error.message}`);
    return Response.json({ ok: true });
  },
});
