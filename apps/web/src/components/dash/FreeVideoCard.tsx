"use client";

import Link from "next/link";
import { useState } from "react";
import { Play, X } from "lucide-react";
import { useDashboard } from "@/lib/data/store";
import type { Video } from "@/lib/data/types";
import DownloadButton from "./DownloadButton";
import { freeVideoState } from "./freeVideo";
import Overlay from "./Overlay";
import VideoPlayer from "./VideoPlayer";

/** Where the free videos stand: being made, ready to watch and download, or failed and given back. */
export default function FreeVideoCard({ gameId, hasPlan }: { gameId: string; hasPlan: boolean }) {
  const d = useDashboard();
  const [open, setOpen] = useState<Video | null>(null);
  const mine = d.videos.filter((v) => v.gameId === gameId);
  const f = freeVideoState(mine);
  if (!f) return null;
  const { video, state } = f;
  const ready = mine.filter((v) => v.isTrial && v.status === "ready" && v.hasPreview);
  const left = d.account.freeVideos;
  const upgrade = !hasPlan && <Link href="/app/upgrade" className="btn btn-block">Post daily. See plans</Link>;
  const text =
    state === "failed" ? ["Your free video didn't work out", "You got it back, so nothing was used. Open your game in Studio and press Film in the app to try again."]
    : state === "ready" ? (ready.length
      ? [ready.length === 1 ? "Your free video is ready" : "Your free videos are ready", "Watch and download them here for 7 days."]
      : ["Your free videos were removed", "We keep free videos for 7 days after they are made."])
    : video.status === "validating"
      ? ["We're editing your free video", "This usually takes a few minutes. You can close this page, the video will be here when you're back."]
      : ["We're filming your free video", "Keep Roblox Studio and the app open on your PC. Editing starts right after, and takes a few minutes."];
  return (
    <section aria-labelledby="free-h" className="anim-in mb-6 rounded-[20px] border border-line bg-surface p-5 shadow-card">
      <div role="status">
        <h2 id="free-h" className="font-display text-xl font-black">{text[0]}</h2>
        <p className="mt-1 text-sm text-muted">{text[1]}</p>
        {state === "making" && (
          <div aria-hidden className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full w-1/3 animate-pulse rounded-full bg-white/60" /></div>
        )}
      </div>
      {ready.length > 0 && (
        <ul className="mt-4 divide-y divide-line border-y border-line">
          {ready.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-3 py-3">
              <span className="min-w-0 flex-1 basis-[200px] font-semibold">{v.hookText || "Free video"}</span>
              <button type="button" className="btn btn-quiet" aria-label={`Watch: ${v.hookText}`} onClick={() => setOpen(v)}><Play size={16} fill="currentColor" aria-hidden /> Watch</button>
              <DownloadButton video={v} />
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p className="min-w-0 flex-1 basis-[260px] text-sm text-muted">
          Free videos are download only and have a watermark. {hasPlan ? "" : "Posting to TikTok, Shorts and Reels, without the watermark, needs a plan. "}
          {left > 0 && <strong className="font-semibold text-text">{left} free {left === 1 ? "video" : "videos"} left: press Film in the app to make the next one.</strong>}
        </p>
        {upgrade}
      </div>
      {open && (
        <Overlay side="sheet" label="Your free video" onClose={() => setOpen(null)}>
          {(close) => (
            <div className="flex flex-col items-center gap-5 p-5">
              <div className="flex w-full items-center justify-between">
                <h2 className="font-display text-lg font-extrabold">Your free video</h2>
                <button type="button" onClick={close} aria-label="Close" className="btn btn-quiet size-9 !p-0"><X size={16} aria-hidden /></button>
              </div>
              <div className="w-full max-w-[300px] overflow-hidden rounded-[20px] border border-line shadow-card"><VideoPlayer video={open} /></div>
              <div className="flex flex-wrap justify-center gap-3"><DownloadButton video={open} />{upgrade}</div>
            </div>
          )}
        </Overlay>
      )}
    </section>
  );
}
