"use client";

import { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";

export type MenuItem = { label: string; onSelect: () => void; disabled?: boolean; danger?: boolean };

/** "..." button + popover that grows from the button's corner. */
export default function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
    const down = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Tab") setOpen(false);
    else if (e.key === "Escape") {
      setOpen(false);
      btn.current?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const els = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
      const i = els.indexOf(document.activeElement as HTMLElement);
      els[(i + (e.key === "ArrowDown" ? 1 : -1) + els.length) % els.length]?.focus();
    }
  };

  return (
    <div ref={root} className="relative" onKeyDown={onKey}>
      <button ref={btn} type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="btn btn-quiet size-10 !p-0">
        <MoreHorizontal size={18} aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label={label} className="pop-menu absolute right-0 top-full z-30 mt-1 w-44 rounded-[14px] border border-line bg-surface p-1 shadow-card">
          {items.map((it) => (
            <button
              key={it.label} type="button" role="menuitem" disabled={it.disabled}
              onClick={() => {
                setOpen(false);
                btn.current?.focus(); // the item is gone, so keep the keyboard where it was
                it.onSelect();
              }}
              className={`block w-full rounded-[10px] px-3 py-2 text-left text-sm font-medium transition-colors duration-100 disabled:opacity-40 hover:enabled:bg-white/[0.07] focus-visible:bg-white/[0.07] ${it.danger ? "text-red-300" : ""}`}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
