import * as Sentry from "@sentry/nextjs";
import { verifyZernioSignature } from "@bloxreel/platforms";
import { serverEnv } from "@/lib/env";
import { fail, unavailable } from "@/lib/server/guard";
import { zernio } from "@/lib/server/oauth";
import { createAdminSupabase } from "@/lib/supabase/admin";

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;

/** For an event without a time: does Zernio have the account connected right now? A failed read throws, so Zernio sends it again. */
async function connectedNow(db: Db, accountId: string): Promise<boolean> {
  const zc = zernio();
  if (!zc) return false;
  const a = await db.from("social_accounts").select("user_id").eq("zernio_account_id", accountId).maybeSingle();
  if (a.error) throw new Error(`social_accounts read: ${a.error.message}`);
  if (!a.data) return false;
  const p = await db.from("profiles").select("zernio_profile_id").eq("id", a.data.user_id).maybeSingle();
  if (p.error) throw new Error(`profiles read: ${p.error.message}`);
  if (!p.data?.zernio_profile_id) return false;
  return (await zc.listAccounts(p.data.zernio_profile_id)).some((x) => x.id === accountId && x.status === "connected");
}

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
    const e = JSON.parse(raw) as { type?: string; createdAt?: string; data?: { object?: { id?: string }; reason?: { type?: string } } };
    const id = e.data?.object?.id;
    // intentional = our own disconnect, the row is already gone.
    if (e.type === "account.disconnected" && id && e.data?.reason?.type !== "intentional") {
      // A late event must not undo a reconnect that happened after it.
      const at = Date.parse(e.createdAt ?? "");
      if (!Number.isNaN(at) || !(await connectedNow(db, id))) {
        const q = db.from("social_accounts").update({ status: "needs_reconnect" }).eq("zernio_account_id", id);
        const { error } = await (Number.isNaN(at) ? q : q.lte("connected_at", new Date(at).toISOString()));
        if (error) throw new Error(`social_accounts update: ${error.message}`);
      }
    }
    return Response.json({ ok: true });
  } catch (err) {
    Sentry.captureException(err);
    return fail(500, "Webhook failed"); // Zernio retries 5xx
  }
}
