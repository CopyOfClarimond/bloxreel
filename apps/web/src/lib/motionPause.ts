import gsap from "gsap";
import { useSyncExternalStore } from "react";

// "Pause animations" on the landing page (WCAG 2.2.2). Scroll-driven motion keeps working: the visitor controls that.
let paused = false;
const subs = new Set<() => void>();

export const motionPaused = () => paused;

export function setMotionPaused(v: boolean) {
  paused = v;
  document.documentElement.classList.toggle("motion-paused", v); // pauses the CSS animations (globals.css)
  for (const t of gsap.globalTimeline.getChildren(true, true, false)) if (t.repeat() === -1) t.paused(v);
  subs.forEach((f) => f());
}

const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useMotionPaused = () => useSyncExternalStore(subscribe, motionPaused, () => false);
