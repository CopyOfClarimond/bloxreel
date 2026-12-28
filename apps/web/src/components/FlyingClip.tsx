"use client";

import { useRef } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { Play } from "lucide-react";
import { motionPaused } from "@/lib/motionPause";

/** A tiny clip that hops from the island into the hero phone, always below the hero text and buttons. Place directly inside the hero section. */
export default function FlyingClip() {
  const root = useRef<HTMLDivElement>(null);

  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add("(min-width: 1024px) and (min-height: 600px) and (prefers-reduced-motion: no-preference)", () => {
      const box = root.current!;
      const card = box.querySelector("[data-clip]")!;
      const ring = box.querySelector("[data-clip-ring]")!;
      let tl: gsap.core.Timeline | undefined;

      const launch = () => {
        const phone = box.parentElement?.querySelector("[data-hero-phone]");
        if (!phone || motionPaused() || document.hidden || window.scrollY >= 40) return;
        const b = box.getBoundingClientRect();
        const p = phone.getBoundingClientRect();
        const text = box.parentElement!.querySelector("[data-hero-text]")!.getBoundingClientRect();
        const floor = text.bottom - b.top + 64; // highest the card's centre may go: half the tilted card below the text
        if (floor > b.height - 48) return; // no room
        const sx = b.width * 0.64;
        const sy = Math.max(floor, b.height * 0.8);
        const tx = p.left + p.width / 2 - b.left;
        const ty = Math.max(floor, p.top - b.top + p.height * 0.12);

        tl?.kill();
        tl = gsap
          .timeline()
          .set(card, { x: sx, y: sy, xPercent: -50, yPercent: -50, scale: 0, rotation: -14, opacity: 1 })
          .set(ring, { x: tx, y: ty, xPercent: -50, yPercent: -50, opacity: 0 })
          .to(card, { scale: 1, duration: 0.2, ease: "back.out(2)" }, 0)
          .to(card, { x: tx, duration: 1.1, ease: "sine.inOut" }, 0.1)
          .to(card, { y: Math.max(floor, Math.min(sy, ty) - 100), duration: 0.5, ease: "power2.out" }, 0.1)
          .to(card, { y: ty, duration: 0.6, ease: "power2.in" }, 0.6)
          .to(card, { rotation: 10, duration: 1.1, ease: "none" }, 0.1)
          .to(card, { scale: 0.2, duration: 0.4, ease: "power2.in" }, 0.8)
          .to(card, { opacity: 0, duration: 0.1 }, 1.15)
          .fromTo(ring, { scale: 0.3, opacity: 0.9 }, { scale: 1.8, opacity: 0, duration: 0.35, ease: "power2.out", immediateRender: false }, 1.18);
      };

      const onScroll = () => {
        if (window.scrollY < 40 || !tl) return;
        tl.kill();
        tl = undefined;
        gsap.to([card, ring], { opacity: 0, duration: 0.12, overwrite: true });
      };

      const timer = window.setInterval(launch, 3500);
      window.addEventListener("scroll", onScroll, { passive: true });

      return () => {
        window.clearInterval(timer);
        window.removeEventListener("scroll", onScroll);
        tl?.kill();
        gsap.killTweensOf([card, ring]);
        gsap.set([card, ring], { opacity: 0 });
      };
    });
    return () => mm.revert();
  });

  return (
    <div ref={root} aria-hidden className="pointer-events-none absolute inset-0 z-30 hidden lg:block">
      <div
        data-clip
        className="absolute left-0 top-0 flex h-[96px] w-[54px] items-center justify-center rounded-[10px] border border-white opacity-0"
        style={{ background: "linear-gradient(160deg,#6d5cff,#ff7ad9)", boxShadow: "0 0 24px rgba(255,255,255,.45)" }}
      >
        <Play size={22} color="#fff" fill="#fff" />
      </div>
      <div
        data-clip-ring
        className="absolute left-0 top-0 size-[120px] rounded-full border-2 border-white/80 opacity-0"
        style={{ background: "radial-gradient(circle, rgba(255,255,255,.55), transparent 70%)" }}
      />
    </div>
  );
}
