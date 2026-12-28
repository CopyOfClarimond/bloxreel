import type { ReactNode } from "react";

const GRADS = [
  ["#7c3aed", "#ec4899"], ["#0ea5e9", "#6366f1"], ["#f97316", "#ef4444"], ["#10b981", "#0ea5e9"],
  ["#eab308", "#f97316"], ["#8b5cf6", "#06b6d4"], ["#ec4899", "#f59e0b"], ["#14b8a6", "#84cc16"],
];
const BLOCK = ["#fde047", "#4ade80", "#f472b6", "#38bdf8", "#fb923c"];

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Stylised fake short: CSS only, 9:16, picks its look from the video id. Size comes from the parent width. */
export default function VideoThumb({
  id, hookText, className = "", children,
}: { id: string; hookText: string; className?: string; children?: ReactNode }) {
  const h = hash(id);
  const [a, b] = GRADS[h % GRADS.length];
  const c = BLOCK[(h >> 3) % BLOCK.length];
  const c2 = BLOCK[(h >> 6) % BLOCK.length];
  const v = (h >> 9) % 3;
  const caption = hookText.split(/\s+/).slice(0, 3).join(" ").toUpperCase();
  return (
    <div
      className={`relative aspect-[9/16] w-full overflow-hidden rounded-[inherit] ${className}`}
      style={{ background: `linear-gradient(160deg, ${a}, ${b})`, containerType: "inline-size" }}
    >
      {/* scene */}
      <span aria-hidden className="absolute rounded-[8%] border-[3px] border-[#000]/40" style={{ width: "16%", aspectRatio: "1", top: "12%", right: v === 1 ? "60%" : "14%", background: c2 }} />
      <span aria-hidden className="absolute rounded-[6%] border-[3px] border-[#000]/40" style={{ width: "22%", aspectRatio: "1", top: `${34 + v * 4}%`, left: `${10 + v * 12}%`, background: c2, opacity: 0.85 }} />
      <span aria-hidden className="absolute inset-x-0 bottom-0 border-t-[3px] border-[#000]/40" style={{ height: "24%", background: "linear-gradient(#34d399, #059669)" }} />
      <span aria-hidden className="absolute rounded-[8%] border-[3px] border-[#000]/50" style={{ width: "30%", aspectRatio: "1", bottom: "22%", left: `${38 + (v - 1) * 10}%`, background: c }}>
        <i className="absolute rounded-full bg-[#000]" style={{ width: "14%", height: "14%", top: "30%", left: "24%" }} />
        <i className="absolute rounded-full bg-[#000]" style={{ width: "14%", height: "14%", top: "30%", right: "24%" }} />
      </span>
      {/* platform-safe area: clear of the top bar and the right-hand buttons. Hidden: the full text is always next to the picture. */}
      <div aria-hidden className="absolute flex items-center justify-center text-center" style={{ inset: "14% 16% 26% 8%" }}>
        <span
          className="font-display font-black leading-[1.05] text-[#fff]"
          style={{ fontSize: "13cqw", WebkitTextStroke: "0.07em #000", paintOrder: "stroke fill", textShadow: "0 0.06em 0 rgba(0,0,0,.5)" }}
        >
          {caption}
        </span>
      </div>
      {children}
    </div>
  );
}
