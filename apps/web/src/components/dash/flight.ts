import gsap from "gsap";

/** Fly a clone of `card` to `target` on an arc (450 ms), shrinking and lifting its shadow mid-air. */
export function flyTo(card: HTMLElement, target: HTMLElement, delay = 0): Promise<void> {
  const r = card.getBoundingClientRect();
  const t = target.getBoundingClientRect();
  const clone = card.cloneNode(true) as HTMLElement;
  clone.removeAttribute("data-card");
  clone.setAttribute("aria-hidden", "true");
  Object.assign(clone.style, {
    position: "fixed", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
    margin: "0", zIndex: "60", pointerEvents: "none", opacity: "1", animation: "none", willChange: "transform",
  });
  document.body.appendChild(clone);
  const dx = t.left + t.width / 2 - (r.left + r.width / 2);
  const dy = t.top + t.height / 2 - (r.top + r.height / 2);
  return new Promise((resolve) => {
    gsap
      .timeline({ delay, onComplete: () => (clone.remove(), resolve()) })
      .to(clone, { x: dx, duration: 0.45, ease: "power1.in" }, 0)
      .to(clone, { y: dy, duration: 0.45, ease: "power2.out" }, 0)
      .to(clone, { scale: 0.9, boxShadow: "0 24px 48px rgba(11,37,64,.3)", duration: 0.12, ease: "power2.out" }, 0)
      .to(clone, { scale: 0.2, opacity: 0.5, duration: 0.33, ease: "power2.in" }, 0.12);
  });
}
