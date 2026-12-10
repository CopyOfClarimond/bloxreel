"use client";

import { Eye } from "lucide-react";
import { useEffect, useState } from "react";

function fmt(n: number) {
  if (n < 1000) return String(n);
  if (n < 1e6) return `${(n / 1000).toFixed(1)}K`;
  return `${(n / 1e6).toFixed(1)}M`;
}

export default function ViewCounter({ start, speed = 1 }: { start: number; speed?: number }) {
  const [n, setN] = useState(start);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => {
      setN((v) => v + Math.round((20 + Math.random() * 140) * speed));
    }, 140);
    return () => clearInterval(id);
  }, [speed]);

  return (
    <span className="inline-flex min-w-[58px] items-center justify-center gap-1 rounded-full border border-white/15 bg-black/60 px-2 py-1">
      <Eye size={12} color="#fff" aria-hidden />
      <span className="text-[11px] font-bold leading-none tabular-nums text-white">{fmt(n)}</span>
    </span>
  );
}
