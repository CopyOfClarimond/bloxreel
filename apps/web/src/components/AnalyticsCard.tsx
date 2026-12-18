import { Check, Sparkles } from "lucide-react";

const BARS = [35, 52, 28, 100, 44, 61, 38];
const DAYS = ["M", "T", "W", "T", "F", "S", "S"];
const REASONS = ["Opens on the goal", "One clear problem to solve", "Short enough to watch to the end"];

export default function AnalyticsCard() {
  return (
    <div className="w-[300px] rounded-[20px] border border-line bg-surface/95 p-[18px] backdrop-blur lg:w-[316px]">
      <div className="flex items-center justify-between">
        <span className="font-display text-[15px] font-extrabold text-white">What worked</span>
        <span className="rounded-md border border-line px-1.5 py-0.5 text-[10px] font-extrabold tracking-[.12em] text-muted">
          EXAMPLE
        </span>
      </div>
      <ul className="mt-4 flex flex-col gap-2">
        {REASONS.map((r) => (
          <li key={r} className="flex items-start gap-2 text-[13px] text-white">
            <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-white text-black">
              <Check size={11} strokeWidth={3} aria-hidden />
            </span>
            {r}
          </li>
        ))}
      </ul>
      <div className="mt-5 flex h-[70px] items-end gap-2">
        {BARS.map((h, i) => (
          <div key={i} className="relative flex-1" style={{ height: `${h}%` }}>
            <div className={`h-full rounded-[4px] ${i === 3 ? "bg-white" : "bg-white/15"}`} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex gap-2">
        {DAYS.map((d, i) => (
          <span key={i} className="flex-1 text-center text-[10px] text-muted">
            {d}
          </span>
        ))}
      </div>
      <p className="mt-1.5 text-[11px] font-extrabold text-white">Example chart, not real results</p>
      <div className="mt-3 border-t border-line pt-3">
        <p className="flex items-start gap-2 text-[12px] font-semibold text-white">
          <Sparkles size={14} className="mt-0.5 shrink-0" aria-hidden />
          Next batch builds on what worked
        </p>
      </div>
    </div>
  );
}
