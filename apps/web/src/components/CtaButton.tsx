"use client";

import { ArrowRight } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { useMagnetic } from "@/lib/useMagnetic";

type Props = {
  href: string;
  children: ReactNode;
  size?: "lg" | "sm";
  variant?: "primary" | "ghost";
  arrow?: boolean;
  className?: string;
};

export default function CtaButton({
  href,
  children,
  size = "sm",
  variant = "primary",
  arrow,
  className = "",
}: Props) {
  const ref = useRef<HTMLAnchorElement>(null);
  const primary = variant === "primary";
  const showArrow = arrow ?? primary;
  useMagnetic(ref, primary ? 0.3 : 0.18);

  return (
    <a ref={ref} href={href} className={`cta cta-${size} cta-${variant} ${className}`}>
      {primary && (
        <>
          <span aria-hidden className="cta-gloss" />
          <span aria-hidden className="cta-sheen">
            <i />
          </span>
        </>
      )}
      <span className="cta-label">{children}</span>
      {showArrow && <ArrowRight size={16} aria-hidden className="cta-arrow" />}
    </a>
  );
}
