import { PLAN_IDS } from "@bloxreel/shared";
import { z } from "zod";
import { route } from "@/lib/api";
import { isDemo, serverEnv } from "@/lib/env";
import { fail, unavailable } from "@/lib/server/guard";
import { paddleClient, priceFor } from "@/lib/server/paddle";
import { planBlocked, PRO_REFUSED } from "@/lib/server/pro";
import { createAdminSupabase } from "@/lib/supabase/admin";

const Adult = z.literal(true); // BACKEND 10: "I'm 18 or older" is required before checkout opens
const Body = z.union([
  z.object({ plan: z.enum(PLAN_IDS), billing: z.enum(["monthly", "yearly"]), adult: Adult }),
  z.object({ pack: z.enum(["pack10", "pack30", "pack90"]), adult: Adult }),
]);

// Creates the Paddle transaction on the server so price and user id can never come from the browser.
// The page opens the Paddle.js overlay with the returned transactionId.
export const POST = route({
  schema: Body,
  limit: "billing",
  auth: "user",
  handler: async ({ body, userId }) => {
    if (isDemo) return Response.json({ demo: true });
    if ("plan" in body && planBlocked(body.plan)) return fail(409, PRO_REFUSED);
    const paddle = paddleClient();
    const db = createAdminSupabase();
    if (!paddle || !db || !userId) return unavailable();

    const e = serverEnv();
    const priceId = "plan" in body ? priceFor(body.plan, body.billing) : { pack10: e.PADDLE_PRICE_PACK10, pack30: e.PADDLE_PRICE_PACK30, pack90: e.PADDLE_PRICE_PACK90 }[body.pack];
    if (!priceId) return unavailable();

    const { data: p } = await db.from("profiles").select("paddle_customer_id, blocked_at, deleted_at").eq("id", userId).maybeSingle();
    if (!p || p.blocked_at || p.deleted_at) return fail(403, "Forbidden");
    if ("plan" in body) {
      const { data: live, error } = await db.from("subscriptions").select("id").eq("user_id", userId).in("status", ["active", "past_due", "paused"]).limit(1);
      if (error) return unavailable();
      if (live.length) return fail(409, "You already have a plan. Change it on the Billing page.");
    }
    await db.from("profiles").update({ adult_confirmed_at: new Date().toISOString() }).eq("id", userId).is("adult_confirmed_at", null);

    const txn = await paddle.transactions.create({
      items: [{ priceId, quantity: 1 }],
      customData: { user_id: userId },
      ...(p.paddle_customer_id ? { customerId: p.paddle_customer_id } : {}),
    });
    return Response.json({ transactionId: txn.id });
  },
});
