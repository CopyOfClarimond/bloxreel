import * as Sentry from "@sentry/nextjs";
import { NodeRuntime, Webhooks } from "@paddle/paddle-node-sdk";
import { serverEnv } from "@/lib/env";
import { fail, unavailable } from "@/lib/server/guard";
import { processPaddleEvent, type PaddleEvt } from "@/lib/server/paddle";
import { createAdminSupabase } from "@/lib/supabase/admin";

// The SDK only sets up its crypto provider inside the Paddle constructor, so Webhooks alone always fails verification.
NodeRuntime.initialize();

// No origin or cookie auth: the signature on the raw body is the auth. Not rate limited (BACKEND 11.1).
export async function POST(req: Request): Promise<Response> {
  try {
    const secret = serverEnv().PADDLE_WEBHOOK_SECRET;
    const db = createAdminSupabase();
    if (!secret || !db) return unavailable();

    const raw = await req.text(); // raw body: parsing first would break the HMAC
    if (raw.length > 512 * 1024) return fail(413, "Request too large");
    const sig = req.headers.get("paddle-signature");
    if (!sig) return fail(400, "Missing signature");

    let evt: Awaited<ReturnType<Webhooks["unmarshal"]>>;
    try {
      evt = await new Webhooks().unmarshal(raw, secret, sig);
    } catch {
      return fail(400, "Bad signature");
    }
    const outcome = await processPaddleEvent(db, evt as unknown as PaddleEvt);
    return Response.json({ ok: true, outcome });
  } catch (e) {
    Sentry.captureException(e);
    return fail(500, "Something went wrong"); // Paddle retries on non-2xx
  }
}
