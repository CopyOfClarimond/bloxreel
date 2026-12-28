"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let openSheets = 0;
let navigating = false; // a sheet closed by going somewhere else: its history entry stays

/** Modal side panel: scrim, focus trap, Esc, animated in and out. `side="sheet"` = bottom sheet on mobile, right panel on desktop. */
export default function Overlay({
  side, label, onClose, className = "", children,
}: { side: "left" | "right" | "sheet"; label: string; onClose: () => void; className?: string; children: (close: (leaving?: unknown) => void) => ReactNode }) {
  const [closing, setClosing] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  // close(true) before a router.replace; a click handler passes its event, which does not count
  const close = useCallback((away?: unknown) => {
    if (away === true) navigating = true;
    if (closing) return;
    // Fields save on blur; removing a focused field from the page never fires it, so typed text would be lost.
    const el = document.activeElement as HTMLElement | null;
    if (el?.closest('[role="dialog"]')) el.blur();
    setClosing(true);
    setTimeout(onClose, 150);
  }, [closing, onClose]);

  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  // The Back button closes the sheet: one history entry per open sheet, `ovDepth` counts nested ones.
  useEffect(() => {
    const at = () => (history.state?.ovDepth ?? 0) as number;
    const d = ++openSheets;
    navigating = false;
    // keeps Next's own state, so its router treats this as the same page
    if (at() < d) history.pushState({ ...history.state, ovDepth: d }, "");
    const onPop = () => at() < d && closeRef.current();
    window.addEventListener("popstate", onPop);
    return () => {
      openSheets--;
      window.removeEventListener("popstate", onPop);
      // Later, so a remount or the next sheet can take the entry over. Never while navigating: back() would cancel it.
      setTimeout(() => openSheets < d && at() === d && !navigating && history.back());
    };
  }, []);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const p = panel.current;
    (p?.querySelector<HTMLElement>("[data-autofocus]") ?? p?.querySelector<HTMLElement>(FOCUSABLE) ?? p)?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return closeRef.current();
      if (e.key !== "Tab" || !p) return;
      const f = [...p.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (!p.contains(document.activeElement)) {
        e.preventDefault(); // the focused control was removed or disabled
        first.focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, []);

  const pos =
    side === "left" ? "inset-y-0 left-0 w-[280px] max-w-[85vw]"
    : side === "right" ? "inset-y-0 right-0 w-[480px] max-w-full"
    : "inset-0 md:left-auto md:w-[480px]";

  return createPortal(
    <div className="fixed inset-0 z-50">
      <div className="ov-scrim absolute inset-0 bg-[#0b2540]/50" data-closing={closing || undefined} onClick={close} aria-hidden />
      <div
        ref={panel} data-lenis-prevent role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
        data-side={side} data-closing={closing || undefined}
        onClickCapture={(e) => {
          // A new tab, a new window or a download leaves this page here.
          const newTab = e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey;
          if (!newTab && (e.target as Element).closest("a[href]:not([target]):not([download])")) navigating = true;
        }}
        className={`ov-panel absolute overflow-y-auto border-line bg-bg outline-none md:border-l ${pos} ${className}`}
      >
        {children(close)}
      </div>
    </div>,
    document.body,
  );
}
