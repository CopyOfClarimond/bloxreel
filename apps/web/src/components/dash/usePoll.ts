"use client";

import { useEffect } from "react";
import { useDashboard } from "@/lib/data/store";

/** Quietly re-reads the account every `ms` and on tab focus while `on` (setup screens waiting for the PC). Pauses in a hidden tab. */
export function usePoll(on: boolean, ms = 4000) {
  const { reload } = useDashboard();
  useEffect(() => {
    if (!on) return;
    const quiet = () => document.hidden || reload(true);
    const t = setInterval(quiet, ms);
    window.addEventListener("focus", quiet);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", quiet);
    };
  }, [on, ms, reload]);
}
