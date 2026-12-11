import { z } from "zod";
import { isDemo } from "@/lib/env";
import { desktopRoute, fail } from "@/lib/server/guard";
import { abortMultipart } from "@/lib/server/r2";
import { parseUploadKey } from "@/lib/server/uploads";

export const POST = desktopRoute({
  schema: z.object({ key: z.string().max(200), uploadId: z.string().min(1).max(512) }),
  limit: "uploadUrl",
  device: true,
  handler: async ({ body, dev }) => {
    const k = parseUploadKey(body.key);
    if (!k || k.userId !== dev!.userId) return fail(400, "Bad upload key");
    if (!isDemo) await abortMultipart(body.key, body.uploadId); // no-op when R2 is not configured
    return Response.json({ ok: true });
  },
});
