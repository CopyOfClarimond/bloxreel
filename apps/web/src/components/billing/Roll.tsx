"use client";

import gsap from "gsap";
import { useEffect, useRef } from "react";

/** Simple odometer: counts up to `value` on mount/change. Reduced motion: jumps. */
export default function Roll({ value, prefix = "" }: { value: number; prefix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const from = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = (n: number) => (el.textContent = prefix + Math.round(n).toLocaleString("en-US"));
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      set(value);
      from.current = value;
      return;
    }
    const o = { n: from.current };
    const tw = gsap.to(o, {
      n: value,
      duration: 0.6,
      ease: "power2.out",
      onUpdate: () => set(o.n),
      onComplete: () => {
        from.current = value;
      },
    });
    return () => {
      tw.kill();
      from.current = o.n;
    };
  }, [value, prefix]);
  return (
    <span ref={ref} className="tabular-nums">
      {prefix}
      {value.toLocaleString("en-US")}
    </span>
  );
}
