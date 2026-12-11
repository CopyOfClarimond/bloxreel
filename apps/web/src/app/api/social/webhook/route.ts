import * as Sentry from "@sentry/nextjs";
import { verifyZernioSignature } from "@bloxreel/platforms";
import { serverEnv } from "@/lib/env";
import { fail, unavailable } from "@/lib/server/guard";
import { createAdminSupabase } from "@/lib/supabase/admin";

// Zernio -> us. Only account.disconnected matters: a dead login must show "Needs reconnect" without waiting for a failed post.
// Register once: POST https://api.zernio.com/v2/webhooks { name, url: <site>/api/social/webhook, events: ["account.disconnected"] }.
// verify: https://docs.zernio.com/webhooks.md (X-Zernio-Signature; payload ids at account.accountId)
export async function POST(req: Request): Promise<Response> {
  const secret = serverEnv().ZERNIO_WEBHOOK_SECRET;
  const db = createAdminSupabase();
  if (!secret || !db) return unavailable();

  const raw = await req.text();
  if (!verifyZernioSignature(raw, req.headers.get("x-zernio-signature"), secret)) return fail(400, "Bad signature");
  try {
    const e = JSON.parse(raw) as { event?: string; account?: { accountId?: string; disconnectionType?: string } };
    const id = e.account?.accountId;
    // intentional = our own disconnect, the row is already gone.
    if (e.event === "account.disconnected" && id && e.account?.disconnectionType !== "intentional") {
      await db.from("social_accounts").update({ status: "needs_reconnect" }).eq("zernio_account_id", id);
    }
    return Response.json({ ok: true });
  } catch (err) {
    Sentry.captureException(err);
    return fail(500, "Webhook failed"); // Zernio retries 5xx
  }
}
