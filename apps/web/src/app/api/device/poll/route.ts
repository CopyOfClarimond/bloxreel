import { z } from "zod";
import { isDemo } from "@/lib/env";
import { desktopRoute, unavailable } from "@/lib/server/guard";
import { pollDevice } from "@/lib/server/device";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const POST = desktopRoute({
  schema: z.object({ deviceCode: z.string().min(20).max(128) }),
  limit: "api",
  handler: async ({ body }) => {
    const db = createAdminSupabase();
    if (!isDemo && !db) return unavailable();
    return Response.json(await pollDevice(db, body.deviceCode));
  },
});
