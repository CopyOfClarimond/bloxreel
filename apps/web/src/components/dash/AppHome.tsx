"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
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

  // Self-updating checklist: re-read the account every 4 s (and on tab focus) until the first game shows up.
  // Lazy read is safe: the list only renders after the dashboard loads on the client (skeleton before that).
  const [downloaded, setDownloaded] = useState(() => typeof window !== "undefined" && localStorage.getItem("br_downloaded") === "1");
  const { reload } = d;
  useEffect(() => {
    if (first) return;
    const quiet = () => reload(true);
    const t = setInterval(quiet, 4000);
    window.addEventListener("focus", quiet);
    return () => { clearInterval(t); window.removeEventListener("focus", quiet); };
  }, [first, reload]);

  if (first || d.status === "loading") return <Skeleton className="h-40" />;

  const linked = d.account.devicesLinked > 0;
  const done = [downloaded || linked, linked, false, false];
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
      {linked ? (
        <p className="mt-6 text-center text-sm font-semibold text-muted">Next: open your game in Roblox Studio, then press Film in the BloxReel app. This page updates by itself.</p>
      ) : (
        <a href={DOWNLOAD_URL} onClick={() => { localStorage.setItem("br_downloaded", "1"); setDownloaded(true); }} className="btn btn-block mt-6 w-full !h-12">Download for Windows</a>
      )}
    </div>
  );
}
