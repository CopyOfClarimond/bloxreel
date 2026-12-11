import { z } from "zod";
import { LIMITS } from "@bloxreel/shared";
import { isDemo } from "@/lib/env";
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
    if (isDemo || !db) return Response.json({ key, partSize: parts.partSize, ...(await startMultipart(key, parts.count)) });

    const { data: v } = await db.from("videos").select("id, status").eq("id", body.videoId).eq("user_id", userId).maybeSingle();
    if (!v) return fail(404, "Video not found");
    if (!STARTABLE.includes(v.status)) return fail(409, "Video is not ready for upload");
    const { data: p } = await db.from("profiles").select("blocked_at, upload_strikes").eq("id", userId).maybeSingle();
    if (!p || p.blocked_at || p.upload_strikes >= LIMITS.maxUploadStrikes) return fail(403, "Uploads are blocked");
    const { data: used } = await db.rpc("storage_used", { p_user: userId });
    if (Number(used ?? 0) + body.bytes > LIMITS.storageQuotaBytes) return fail(413, "Storage quota reached");

    const started = await startMultipart(key, parts.count);
    // Declared size is what complete checks the real object against.
    const patch = body.kind === "final" ? { status: "uploading", bytes: body.bytes, master_key: key } : { status: "uploading" };
    await db.from("videos").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", body.videoId);
    return Response.json({ key, partSize: parts.partSize, ...started });
  },
});
