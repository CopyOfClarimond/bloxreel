import { publicEnv } from "@/lib/env";
import { scrubEvent } from "@/lib/scrub";

// Dynamic import keeps the Sentry bundle out of every page when no DSN is set.
if (publicEnv.NEXT_PUBLIC_SENTRY_DSN) {
  import("@sentry/nextjs").then((Sentry) =>
    Sentry.init({
      dsn: publicEnv.NEXT_PUBLIC_SENTRY_DSN,
      tracesSampleRate: 0.1,
      beforeSend: (event) => scrubEvent(event),
      beforeSendTransaction: (event) => scrubEvent(event), // traces carry URLs too
    }),
  );
}
