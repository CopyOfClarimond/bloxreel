import * as Sentry from "@sentry/nextjs";
import { verifyZernioSignature } from "@bloxreel/platforms";
import { serverEnv } from "@/lib/env";
import { fail, unavailable } from "@/lib/server/guard";
import { createAdminSupabase } from "@/lib/supabase/admin";

// Zernio -> us. Only account.disconnected matters: a dead login must show "Needs reconnect" without waiting for a failed post.
// Register once: POST https://api.zernio.com/v2/webhooks { name, url: <site>/api/social/webhook, events: ["account.disconnected"] }
// with an Idempotency-Key header. It must be a v2 webhook: v1 ones sign and shape the body differently.
// Payload: AccountDisconnectedWebhook in https://zernio.com/openapi-v2.json
export async function POST(req: Request): Promise<Response> {
  const secret = serverEnv().ZERNIO_WEBHOOK_SECRET;
  const db = createAdminSupabase();
  if (!secret || !db) return unavailable();

  const raw = await req.text();
  if (!verifyZernioSignature(raw, req.headers, secret)) return fail(400, "Bad signature");
  try {
    const e = JSON.parse(raw) as { type?: string; data?: { object?: { id?: string }; reason?: { type?: string } } };
    const id = e.data?.object?.id;
    // intentional = our own disconnect, the row is already gone.
    if (e.type === "account.disconnected" && id && e.data?.reason?.type !== "intentional") {
      const { error } = await db.from("social_accounts").update({ status: "needs_reconnect" }).eq("zernio_account_id", id);
      if (error) throw new Error(`social_accounts update: ${error.message}`);
    }
    return Response.json({ ok: true });
  } catch (err) {
    Sentry.captureException(err);
    return fail(500, "Webhook failed"); // Zernio retries 5xx
  }
}
