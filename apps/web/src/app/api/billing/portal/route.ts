import { z } from "zod";
import { route } from "@/lib/api";
import { isDemo } from "@/lib/env";
import { fail, unavailable } from "@/lib/server/guard";
import { paddleClient } from "@/lib/server/paddle";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const POST = route({
  schema: z.object({}),
  limit: "billing",
  auth: "user",
  handler: async ({ userId }) => {
    if (isDemo) return Response.json({ demo: true });
    const paddle = paddleClient();
    const db = createAdminSupabase();
    if (!paddle || !db || !userId) return unavailable();
    const { data: p } = await db.from("profiles").select("paddle_customer_id").eq("id", userId).maybeSingle();
    if (!p?.paddle_customer_id) return fail(404, "No billing yet");
    const { data: subs } = await db.from("subscriptions").select("paddle_subscription_id").eq("user_id", userId).neq("status", "canceled");
    const s = await paddle.customerPortalSessions.create(p.paddle_customer_id, (subs ?? []).map((r) => r.paddle_subscription_id));
    return Response.json({ url: s.urls.general.overview });
  },
});
