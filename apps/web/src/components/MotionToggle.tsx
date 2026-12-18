"use client";

import { Pause, Play } from "lucide-react";
import { useEffect } from "react";
import { setMotionPaused, useMotionPaused } from "@/lib/motionPause";

export default function MotionToggle() {
  const paused = useMotionPaused();
  useEffect(() => () => setMotionPaused(false), []); // the button is only on this page
  const label = paused ? "Play animations" : "Pause animations";
  return (
    <button
      type="button" data-motion-toggle aria-label={label} title={label} onClick={() => setMotionPaused(!paused)}
      className="grid size-8 shrink-0 place-items-center rounded-full text-muted transition-colors hover:text-white motion-reduce:hidden"
    >
      {paused ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}
    </button>
  );
}
