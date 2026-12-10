"use client";

import gsap from "gsap";
import { useEffect, type RefObject } from "react";

const MARGIN = 24;

export function useMagnetic(ref: RefObject<HTMLElement | null>, strength = 0.3) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (
      window.matchMedia("(hover: none)").matches ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;

    const qx = gsap.quickTo(el, "x", { duration: 0.4, ease: "power3" });
    const qy = gsap.quickTo(el, "y", { duration: 0.4, ease: "power3" });
    let inside = false;

    let hovering = false;
    const to = (s: number, d: number) => gsap.to(el, { scale: s, duration: d, ease: "power2.out", overwrite: false });
    const onEnter = () => {
      if (document.documentElement.classList.contains("sb-drag")) return;
      hovering = true;
      to(1.03, 0.15);
    };
    const onLeave = () => { hovering = false; to(1, 0.15); };
    const onDown = () => to(0.97, 0.08);
    const onUp = () => to(hovering ? 1.03 : 1, 0.12);
    el.addEventListener("pointerenter", onEnter);
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointerup", onUp);

    const onMove = (e: PointerEvent) => {
      if (document.documentElement.classList.contains("sb-drag")) return; // user is dragging the scrollbar
      const r = el.getBoundingClientRect();
      const near =
        e.clientX >= r.left - MARGIN &&
        e.clientX <= r.right + MARGIN &&
        e.clientY >= r.top - MARGIN &&
        e.clientY <= r.bottom + MARGIN;
      if (near) {
        inside = true;
        // r includes the current translate, so recentre on the untranslated box
        const cx = r.left + r.width / 2 - (gsap.getProperty(el, "x") as number);
        const cy = r.top + r.height / 2 - (gsap.getProperty(el, "y") as number);
        qx((e.clientX - cx) * strength);
        qy((e.clientY - cy) * strength);
      } else if (inside) {
        inside = false;
        qx(0);
        qy(0);
      }
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerenter", onEnter);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointerup", onUp);
      gsap.killTweensOf(el);
      gsap.set(el, { x: 0, y: 0, scale: 1 });
    };
  }, [ref, strength]);
}
