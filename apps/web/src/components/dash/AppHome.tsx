"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Check } from "lucide-react";
import { useDashboard } from "@/lib/data/store";
import { DOWNLOAD_URL } from "@/components/onboarding/mock";
import { Skeleton } from "./ui";

export default function AppHome() {
  const d = useDashboard();
  const router = useRouter();
  const first = d.games[0];
  useEffect(() => {
    if (first) router.replace(`/app/games/${first.id}/approve`);
  }, [first, router]);

  if (first || d.status === "loading") return <Skeleton className="h-40" />;

  const done = [false, d.account.devicesLinked > 0, false, false];
  const steps = ["Download the app", "Link your PC", "Open your game in Studio", "Get your free video"];
  return (
    <div className="anim-in mx-auto max-w-xl rounded-[20px] border border-line bg-surface p-8 shadow-card">
      <div aria-hidden className="mb-5 flex items-end gap-2">
        <span className="bob size-9 rounded-[8px] border-[3px] border-black bg-sky-400" />
        <span className="sway size-12 rounded-[10px] border-[3px] border-black bg-yellow-300" />
      </div>
      <h2 className="font-display text-2xl font-black">Let&apos;s get your first video</h2>
      <ol className="mt-5 flex flex-col gap-2">
        {steps.map((s, i) => (
          <li key={s} className="flex items-center gap-3 rounded-[12px] border border-line p-3 text-sm font-semibold">
            <span className={`grid size-6 place-items-center rounded-full border-2 ${done[i] ? "border-emerald-400 bg-emerald-400 text-black" : "border-white/25"}`}>
              {done[i] && <Check size={14} strokeWidth={4} aria-label="Done" />}
            </span>
            <span className={done[i] ? "text-muted line-through" : ""}>{s}</span>
          </li>
        ))}
      </ol>
      <a href={DOWNLOAD_URL} className="btn btn-block mt-6 w-full !h-12">Download for Windows</a>
    </div>
  );
}
