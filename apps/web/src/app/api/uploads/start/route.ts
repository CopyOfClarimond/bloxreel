import { z } from "zod";
import { LIMITS } from "@bloxreel/shared";
import { isDemo } from "@/lib/env";
import { limit } from "@/lib/ratelimit";
import { desktopRoute, fail, unavailable } from "@/lib/server/guard";
import { r2Configured, startMultipart } from "@/lib/server/r2";
import { maxBytesFor, planParts, UUID_RE, uploadKey } from "@/lib/server/uploads";
import { createAdminSupabase } from "@/lib/supabase/admin";

const STARTABLE = ["reserved", "recording", "uploading"];

export const POST = desktopRoute({
  schema: z.object({ videoId: z.string().regex(UUID_RE), kind: z.enum(["clip", "final"]), bytes: z.number().int().positive() }),
  limit: "uploadUrl",
  device: true,
  handler: async ({ body, dev }) => {
    const userId = dev!.userId;
    const parts = planParts(body.bytes);
    if (body.bytes > maxBytesFor(body.kind) || !parts || parts.count > LIMITS.maxUploadParts) return fail(413, "File too large");

    const db = createAdminSupabase();
    if (!isDemo && (!db || !r2Configured())) return unavailable();
    const key = uploadKey(userId, body.videoId, body.kind);
    if (isDemo || !db) return Response.json({ key, partSize: parts.partSize, ...(await startMultipart(key, parts, body.bytes)) });

    const { data: v } = await db.from("videos").select("id, status, is_trial").eq("id", body.videoId).eq("user_id", userId).maybeSingle();
    if (!v) return fail(404, "Video not found");
    if (!STARTABLE.includes(v.status)) return fail(409, "Video is not ready for upload");
    if (body.kind === "final" && v.is_trial) return fail(409, "The free video is finished on our server");
    const { data: p } = await db.from("profiles").select("blocked_at, upload_strikes").eq("id", userId).maybeSingle();
    if (!p || p.blocked_at || p.upload_strikes >= LIMITS.maxUploadStrikes) return fail(403, "Uploads are blocked");
    const { data: used, error: usedErr } = await db.rpc("storage_used", { p_user: userId });
    if (usedErr) throw new Error(`storage_used: ${usedErr.message}`);
    if (Number(used ?? 0) + body.bytes > LIMITS.storageQuotaBytes) return fail(413, "Storage quota reached");

    // Clips and abandoned uploads are in no quota, so what a user may start per day is.
    const r = await limit("uploadMb", userId, Math.ceil(body.bytes / 1e6));
    if (!r.ok) return fail(429, "Daily upload limit reached", undefined, { "Retry-After": String(r.retryAfterS) });

    const started = await startMultipart(key, parts, body.bytes);
    // Declared size is what complete checks the real object against.
    const patch = body.kind === "final" ? { status: "uploading", bytes: body.bytes, master_key: key } : { status: "uploading" };
    // Status again in the filter: a refund that landed meanwhile must not be undone.
    const { data: moved, error } = await db.from("videos").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", body.videoId).in("status", STARTABLE).select("id");
    if (error) throw new Error(`videos update: ${error.message}`);
    if (!moved?.length) return fail(409, "Video is not ready for upload");
    return Response.json({ key, partSize: parts.partSize, ...started });
  },
});
