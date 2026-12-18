import { z } from "zod";
import { isDemo } from "@/lib/env";
import { desktopRoute, unavailable } from "@/lib/server/guard";
import { startDevice } from "@/lib/server/device";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const POST = desktopRoute({
  schema: z.object({ installId: z.string().min(8).max(64), deviceName: z.string().trim().min(1).max(60) }),
  limit: "deviceStart",
  handler: async ({ body }) => {
    const db = createAdminSupabase();
    if (!isDemo && !db) return unavailable();
    return Response.json(await startDevice(db, body));
  },
});
