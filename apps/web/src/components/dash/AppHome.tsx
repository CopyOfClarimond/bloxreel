"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { useDashboard } from "@/lib/data/store";
import { DOWNLOAD_URL } from "@/components/onboarding/mock";
import { useDevice } from "@/components/onboarding/useDevice";
import { freeVideoState } from "./freeVideo";
import { usePoll } from "./usePoll";
import { ErrorState, Skeleton } from "./ui";

export default function AppHome() {
  const d = useDashboard();
  const router = useRouter();
  const trial = freeVideoState(d.videos);
  const first = d.games.find((g) => g.id === trial?.video.gameId) ?? d.games[0]; // the game with the newest free video first
  useEffect(() => {
    if (first) router.replace(`/app/games/${first.id}/approve`);
  }, [first, router]);

  // Self-updating checklist: re-read the account every 4 s (and on tab focus) until the first game shows up.
  // Lazy read is safe: the list only renders after the dashboard loads on the client (skeleton before that).
  const [downloaded, setDownloaded] = useState(() => typeof window !== "undefined" && localStorage.getItem("br_downloaded") === "1");
  usePoll(!first && d.status === "ready");
  const phone = useDevice() === "mobile";

  if (d.status === "error") return <ErrorState onRetry={d.reload} what="your dashboard" />;
  if (first || d.status === "loading") return <Skeleton className="h-40" />;

  const linked = d.account.devicesLinked > 0;
  const done = [downloaded || linked, linked, false, false];
  const steps = ["Download the app", "Link your PC", "Open your game in Studio", "Get your first free video"];
  return (
    <div className="anim-in mx-auto max-w-xl rounded-[20px] border border-line bg-surface p-8">
      <div aria-hidden className="mb-5 flex items-end gap-2">
        <span className="bob size-9 rounded-[8px] border-[3px] border-white bg-sky-400" />
        <span className="sway size-12 rounded-[10px] border-[3px] border-white bg-yellow-300" />
      </div>
      <h2 className="font-display text-2xl font-black">Let&apos;s get your first video</h2>
      {d.account.freeVideos > 0 && <p className="mt-1 text-sm text-muted">You have {d.account.freeVideos} free videos to watch and download. Posting needs a plan or a video pack.</p>}
      <ol className="mt-5 flex flex-col gap-2">
        {steps.map((s, i) => (
          <li key={s} className="flex items-center gap-3 rounded-[12px] border border-line p-3 text-sm font-semibold">
            <span className={`grid size-6 place-items-center rounded-full border-2 ${done[i] ? "border-emerald-400 bg-emerald-400 text-white" : "border-white/25"}`}>
              {done[i] && <><Check size={14} strokeWidth={4} aria-hidden /><span className="sr-only">Done: </span></>}
            </span>
            <span className={done[i] ? "text-muted line-through" : ""}>{s}</span>
          </li>
        ))}
      </ol>
      {linked ? (
        <p className="mt-6 text-center text-sm font-semibold text-muted">Next: open your game in Roblox Studio, then press Film in the BloxReel app. This page updates by itself.</p>
      ) : phone ? (
        <Link href="/app/start" className="btn btn-block mt-6 w-full !h-12">Send the app to my PC</Link>
      ) : (
        <a href={DOWNLOAD_URL} onClick={() => { localStorage.setItem("br_downloaded", "1"); setDownloaded(true); }} className="btn btn-block mt-6 w-full !h-12">Download for Windows</a>
      )}
    </div>
  );
}
