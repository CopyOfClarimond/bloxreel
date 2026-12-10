"use client";

import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";

/** Button version of the landing CTA (reuses the .cta styles from globals.css). */
export default function PayButton({
  children,
  onClick,
  disabled,
  hint,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-describedby={disabled && hint ? "pay-hint" : undefined}
        className="cta cta-lg cta-primary w-full max-w-md py-5 text-lg disabled:cursor-not-allowed disabled:opacity-40"
      >
        <span aria-hidden className="cta-gloss" />
        <span className="cta-label">{children}</span>
        <ArrowRight size={18} aria-hidden className="cta-arrow" />
      </button>
      {disabled && hint && (
        <p id="pay-hint" className="text-sm text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
