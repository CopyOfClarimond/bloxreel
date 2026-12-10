"use client";

import { useLayoutEffect, useRef } from "react";
import { reducedMotion } from "@/lib/motion";

/** Slide the element 12px in from the side the new index lies on (not a cross-fade). */
export function useSlide<T extends HTMLElement>(index: number) {
  const ref = useRef<T>(null);
  const prev = useRef<number | null>(null);
  useLayoutEffect(() => {
    const p = prev.current;
    if (p !== null && p !== index && !reducedMotion()) {
      const dx = index > p ? 12 : -12;
      ref.current?.animate([{ opacity: 0, transform: `translateX(${dx}px)` }, { opacity: 1, transform: "none" }], {
        duration: 160,
        easing: "cubic-bezier(0.2,0.8,0.2,1)",
      });
    }
    prev.current = index;
  }, [index]);
  return ref;
}
