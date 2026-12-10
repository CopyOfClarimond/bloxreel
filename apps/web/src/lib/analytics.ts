import { EVENTS, type EventName } from "@bloxreel/shared";
import { publicEnv } from "@/lib/env";

export { EVENTS };

export function track(event: EventName, props?: Record<string, unknown>) {
  if (!publicEnv.NEXT_PUBLIC_POSTHOG_KEY) return;
  import("posthog-js").then(({ default: posthog }) => posthog.capture(EVENTS[event], props));
}
