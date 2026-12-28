import { z } from "zod";
import { isDemo } from "@/lib/env";
import { desktopRoute, unavailable } from "@/lib/server/guard";
import { createAdminSupabase } from "@/lib/supabase/admin";

// The app signs out: its token stops working here too, so a copy of it is worth nothing.
export const POST = desktopRoute({
  schema: z.object({}).passthrough().optional(),
  limit: "api",
  device: true,
  handler: async ({ dev }) => {
    if (isDemo) return Response.json({ ok: true });
    const db = createAdminSupabase();
    if (!db) return unavailable();
    const { error } = await db.from("devices").update({ revoked_at: new Date().toISOString() }).eq("id", dev!.deviceId).is("revoked_at", null);
    if (error) throw new Error(`device sign-out: ${error.message}`);
    return Response.json({ ok: true });
  },
});
