import * as Sentry from "@sentry/nextjs";
import { z } from "zod";
import { route } from "@/lib/api";
import { isDemo } from "@/lib/env";
import { unavailable } from "@/lib/server/guard";
import { enqueue } from "@/lib/server/hooks";
import { disconnectAccounts, zernio } from "@/lib/server/oauth";
import { paddleClient } from "@/lib/server/paddle";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";

// Soft delete now: access ends at once (tokens revoked, devices revoked, subscription cancelled).
// The lifecycle job removes files and rows after 30 days (listSoftDeletedUsers -> deletePrefix + hardDeleteUser).
export const POST = route({
  schema: z.object({ confirm: z.literal("DELETE") }),
  limit: "billing",
  auth: "user",
  handler: async ({ userId }) => {
    if (isDemo) return Response.json({ ok: true, demo: true });
    const db = createAdminSupabase();
    if (!db || !userId) return unavailable();

    const { data: p } = await db.from("profiles").select("email, deleted_at, zernio_profile_id").eq("id", userId).maybeSingle();
    if (!p) return unavailable();
    if (!p.deleted_at) {
      const paddle = paddleClient();
      const { data: subs } = await db.from("subscriptions").select("paddle_subscription_id").eq("user_id", userId).in("status", ["active", "past_due", "paused"]);
      for (const s of subs ?? []) {
        // Best effort: a Paddle outage must not keep the user's data alive; the webhook corrects state later.
        await paddle?.subscriptions.cancel(s.paddle_subscription_id, { effectiveFrom: "immediately" }).catch(() => undefined);
      }
      await disconnectAccounts(db, userId);
      const zc = zernio();
      if (zc && p.zernio_profile_id) {
        // Best effort like Paddle: the profile holds no posts we still need; ops sees an orphan in Sentry.
        await zc.deleteProfile(p.zernio_profile_id).then(() => db.from("profiles").update({ zernio_profile_id: null }).eq("id", userId), (e) => Sentry.captureException(e));
      }
      const now = new Date().toISOString();
      await db.from("devices").update({ revoked_at: now }).eq("user_id", userId).is("revoked_at", null);
      await db.from("profiles").update({ deleted_at: now }).eq("id", userId);
      await db.from("audit_log").insert({ user_id: userId, action: "account_deleted", meta: {} });
      await enqueue("send-email", { kind: "account_deleted", userId, email: p.email });
    }
    await (await createServerSupabase())?.auth.signOut({ scope: "global" });
    return Response.json({ ok: true });
  },
});
