"use client";

import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import gsap from "gsap";

const COLORS = ["#0b2540", "#FACC15", "#38BDF8", "#F472B6", "#7C5CFF"];
const PIECES = Array.from({ length: 36 }, (_, i) => i);

export type ConfettiHandle = { burst: (from: Element) => void };

/** One-shot burst. The same 36 nodes are reused every time. */
export default function Confetti({ ref }: { ref: Ref<ConfettiHandle> }) {
  const root = useRef<HTMLDivElement>(null);

  useImperativeHandle(ref, () => ({
    burst(from) {
      const box = root.current;
      if (!box) return;
      const b = box.getBoundingClientRect();
      const r = from.getBoundingClientRect();
      const x = r.left + r.width / 2 - b.left;
      const y = r.top + r.height / 2 - b.top;
      const rand = gsap.utils.random;

      Array.from(box.children).forEach((el) => {
        const dx = rand(-300, 300);
        const up = rand(80, 320);
        gsap.killTweensOf(el);
        gsap.set(el, { x, y, rotation: rand(0, 360), opacity: 1 });
        gsap.to(el, { x: x + dx, rotation: `+=${rand(-720, 720)}`, duration: 1.4, ease: "power1.out" });
        gsap.to(el, {
          keyframes: [
            { y: y - up, duration: 0.5, ease: "power2.out" },
            { y: y + rand(60, 240), duration: 0.9, ease: "power1.in" },
          ],
        });
        gsap.to(el, { opacity: 0, duration: 0.5, delay: 0.9, ease: "none" });
      });
    },
  }));

  useEffect(() => {
    const nodes = root.current?.children;
    return () => {
      if (nodes) gsap.killTweensOf(Array.from(nodes));
    };
  }, []);

  return (
    <div ref={root} aria-hidden className="pointer-events-none absolute inset-0 z-30">
      {PIECES.map((i) => (
        <i
          key={i}
          className="absolute left-0 top-0 opacity-0"
          style={{ width: i % 3 ? 8 : 5, height: i % 3 ? 8 : 14, background: COLORS[i % COLORS.length] }}
        />
      ))}
    </div>
  );
}
