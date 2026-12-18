"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import { useEffect } from "react";

gsap.registerPlugin(ScrollTrigger);

export default function SmoothScroll() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const lenis = new Lenis({ lerp: 0.08, wheelMultiplier: 0.9, smoothWheel: true });
    lenis.on("scroll", ScrollTrigger.update);
    let dragging = false;
    const tick = (t: number) => { if (!dragging) lenis.raf(t * 1000); };
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);

    const root = document.documentElement;
    // pointer down on the page scrollbar (right of the content box): pause smoothing so the drag is 1:1
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.clientX < root.clientWidth) return;
      dragging = true;
      root.classList.add("sb-drag");
      lenis.scrollTo(window.scrollY, { immediate: true, force: true });
    };
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      root.classList.remove("sb-drag");
      lenis.scrollTo(window.scrollY, { immediate: true, force: true }); // resync, then resume smoothing
    };
    const onMoveCheck = (e: PointerEvent) => { if (dragging && e.buttons === 0) endDrag(); };
    const onNativeScroll = () => { if (dragging) ScrollTrigger.update(); };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", endDrag, true);
    window.addEventListener("mouseup", endDrag, true);
    window.addEventListener("blur", endDrag);
    window.addEventListener("pointermove", onMoveCheck, { passive: true });
    window.addEventListener("scroll", onNativeScroll, { passive: true });

    const veil = document.createElement("div");
    veil.setAttribute("aria-hidden", "true");
    veil.style.cssText = "position:fixed;inset:0;background:var(--bg);opacity:0;pointer-events:none;z-index:40";
    document.body.appendChild(veil);
    let busy = false;
    const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

    const go = (top: number) => {
      if (busy) return;
      top = Math.max(0, top);
      const dist = top - lenis.scroll;
      // Long jumps would scrub through every pinned scene; fade, jump near the target, then glide in.
      if (Math.abs(dist) > window.innerHeight * 1.5) {
        busy = true;
        const lead = Math.sign(dist) * window.innerHeight * 0.5;
        gsap.to(veil, {
          opacity: 1,
          duration: 0.22,
          ease: "power2.in",
          onComplete: () => {
            lenis.scrollTo(top - lead, { immediate: true, force: true });
            ScrollTrigger.update();
            lenis.scrollTo(top, { duration: 0.9, lock: true, easing: easeOut, onComplete: () => { busy = false; } });
            gsap.to(veil, { opacity: 0, duration: 0.5, delay: 0.05, ease: "power2.out" });
          },
        });
        return;
      }
      const d = Math.min(1.6, Math.max(0.8, 0.7 + Math.abs(dist) / 3000));
      lenis.scrollTo(top, { duration: d, lock: true, easing: easeInOut });
    };

    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest<HTMLAnchorElement>("a[href]");
      if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const href = a.getAttribute("href") ?? "";
      // logo / home link while already on the home page: glide to top instead of a router no-op
      if (href === "/" && location.pathname === "/") {
        e.preventDefault();
        e.stopPropagation();
        go(0);
        return;
      }
      if (!href.startsWith("#") || href === "#" || href === "#main") return; // #main = skip link: the browser moves focus
      const el = document.querySelector<HTMLElement>(href);
      if (!el) return;
      e.preventDefault();
      // pinned sections sit inside a .pin-spacer that holds their real place in the page
      const box = el.parentElement?.classList.contains("pin-spacer") ? el.parentElement : el;
      go(box.getBoundingClientRect().top + lenis.scroll - 68);
      // keyboard and screen reader users continue from the section, not from the link
      el.tabIndex = -1;
      el.style.outline = "none";
      el.focus({ preventScroll: true });
    };
    document.addEventListener("click", onClick, true);

    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", endDrag, true);
      window.removeEventListener("mouseup", endDrag, true);
      window.removeEventListener("blur", endDrag);
      window.removeEventListener("pointermove", onMoveCheck);
      window.removeEventListener("scroll", onNativeScroll);
      root.classList.remove("sb-drag");
      veil.remove();
      gsap.killTweensOf(veil);
      gsap.ticker.remove(tick);
      lenis.destroy();
    };
  }, []);

  return null;
}
