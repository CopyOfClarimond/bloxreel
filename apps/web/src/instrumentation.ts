import { features, publicEnv, serverEnv } from "@/lib/env";
import { scrubEvent } from "@/lib/scrub";

export async function register() {
  if (!features.sentry) return;
  const Sentry = await import("@sentry/nextjs");
  Sentry.init({
    dsn: serverEnv().SENTRY_DSN ?? publicEnv.NEXT_PUBLIC_SENTRY_DSN,
    tracesSampleRate: 0.1,
    beforeSend: (event) => scrubEvent(event),
    beforeSendTransaction: (event) => scrubEvent(event), // traces carry URLs too
  });
}

export async function onRequestError(...args: Parameters<typeof import("@sentry/nextjs").captureRequestError>) {
  if (!features.sentry) return;
  (await import("@sentry/nextjs")).captureRequestError(...args);
}
