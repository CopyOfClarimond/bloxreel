import { z } from "zod";
import { route } from "@/lib/api";
import { isDemo } from "@/lib/env";
import { fail, unavailable } from "@/lib/server/guard";
import { disconnectAccounts, platformFromUrl } from "@/lib/server/oauth";
import { UUID_RE } from "@/lib/server/uploads";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const POST = route({
  schema: z.object({ accountId: z.string().regex(UUID_RE).optional() }),
  limit: "socialConnect",
  auth: "user",
  handler: async ({ body, userId, req }) => {
    const platform = platformFromUrl(req);
    if (!platform) return fail(404, "Unknown platform");
    if (isDemo) return Response.json({ ok: true, removed: 0 });
    const db = createAdminSupabase();
    if (!db || !userId) return unavailable();
    const removed = await disconnectAccounts(db, userId, platform, body.accountId);
    await db.from("audit_log").insert({ user_id: userId, action: "social_disconnect", meta: { platform, removed } });
    return Response.json({ ok: true, removed });
  },
});
