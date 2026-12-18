"use client";

import { useCallback, useState, type ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { siInstagram, siTiktok, siYoutube } from "simple-icons";
import type { Platform } from "@bloxreel/shared";

const ICONS = { youtube: siYoutube, tiktok: siTiktok, instagram: siInstagram };

const siName = (p: Platform) => ICONS[p].title;

export function PlatformIcon({ platform, size = 14, className = "" }: { platform: Platform; size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" role="img" aria-label={siName(platform)} className={className}>
      <path d={ICONS[platform].path} />
    </svg>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-[12px] bg-white/[0.06] ${className}`} />;
}

export function ErrorState({ onRetry, what = "this page" }: { onRetry: () => void; what?: string }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-[20px] border border-line bg-surface p-10 text-center shadow-card">
      <p className="font-display text-lg font-extrabold">Couldn&apos;t load {what}</p>
      <p className="text-sm text-muted">Check your connection and try again.</p>
      <button type="button" onClick={() => onRetry()} className="btn btn-quiet">
        <RotateCw size={16} aria-hidden /> Retry
      </button>
    </div>
  );
}

export function Card({ className = "", children }: { className?: string; children: ReactNode }) {
  return <div className={`rounded-[20px] border border-line bg-surface shadow-card ${className}`}>{children}</div>;
}

/** Disable a button while its async action runs. */
export function useBusy() {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>) => {
    setBusy(true);
    try {
      return await fn();
    } finally {
      setBusy(false);
    }
  }, []);
  return [busy, run] as const;
}

export function Toggle({ checked, onChange, label, disabled, describedBy }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; describedBy?: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1.5 text-sm">
      <span>{label}</span>
      <button
        type="button" role="switch" aria-checked={checked} aria-label={label} aria-describedby={describedBy} disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-10 shrink-0 rounded-full border border-white/40 transition-colors duration-150 disabled:opacity-40 ${checked ? "bg-white/40" : "bg-white/10"}`}
      >
        <span className={`absolute left-0.5 top-0.5 size-[18px] rounded-full bg-white transition-transform duration-150 ease-out ${checked ? "translate-x-4" : ""}`} />
      </button>
    </label>
  );
}

export function Chip({ children, tone = "muted", className = "" }: { children: ReactNode; tone?: "muted" | "amber" | "green" | "red"; className?: string }) {
  const t = { muted: "bg-white/[0.07] text-muted", amber: "bg-amber-400/15 text-amber-300", green: "bg-emerald-400/15 text-emerald-300", red: "bg-red-400/15 text-red-300" }[tone];
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ${t} ${className}`}>{children}</span>;
}

export function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="anim-in flex flex-col items-center gap-3 rounded-[20px] border border-line bg-surface px-6 py-14 text-center shadow-card">
      <div aria-hidden className="flex items-end gap-2">
        <span className="bob size-9 rounded-[8px] border-[3px] border-black bg-sky-400" />
        <span className="sway size-12 rounded-[10px] border-[3px] border-black bg-yellow-300" />
        <span className="bob size-9 rounded-[8px] border-[3px] border-black bg-pink-400" style={{ animationDelay: "-1s" }} />
      </div>
      <h2 className="font-display text-xl font-black">{title}</h2>
      <p className="text-sm text-muted">{text}</p>
    </div>
  );
}

export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-[76px] rounded-[20px]" />)}
    </div>
  );
}
