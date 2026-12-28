import type { ReactNode } from "react";

export const card = "rounded-[20px] border border-line bg-surface";

export function Card({ className = "", children }: { className?: string; children: ReactNode }) {
  return <section className={`${card} p-5 ${className}`}>{children}</section>;
}

export function Pill({ tone = "muted", children }: { tone?: "muted" | "ok" | "warn" | "bad"; children: ReactNode }) {
  const t = {
    muted: "border-line text-muted",
    ok: "border-emerald-700/40 text-emerald-700",
    warn: "border-amber-400/40 text-amber-800",
    bad: "border-red-400/40 text-red-700",
  }[tone];
  return <span className={`inline-block whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs ${t}`}>{children}</span>;
}

export const btn =
  "rounded-lg border border-line px-3 py-1.5 text-sm transition-[transform,opacity] duration-150 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none [@media(hover:hover)]:hover:bg-white/5 motion-reduce:transition-none motion-reduce:active:scale-100";
