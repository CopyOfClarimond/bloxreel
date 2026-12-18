"use client";

import { useEffect } from "react";
import { publicEnv } from "@/lib/env";

export default function Analytics() {
  useEffect(() => {
    if (!publicEnv.NEXT_PUBLIC_POSTHOG_KEY || location.pathname === "/unsubscribe") return; // that address holds a personal token
    import("posthog-js").then(({ default: posthog }) =>
      posthog.init(publicEnv.NEXT_PUBLIC_POSTHOG_KEY!, {
        api_host: publicEnv.NEXT_PUBLIC_POSTHOG_HOST,
        persistence: "memory",
        disable_session_recording: true,
        autocapture: false,
        capture_pageview: "history_change",
        person_profiles: "identified_only",
      }),
    );
  }, []);
  return null;
}
