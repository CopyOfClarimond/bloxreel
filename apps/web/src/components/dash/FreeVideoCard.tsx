"use client";

import Link from "next/link";
import { useState } from "react";
import { Play, X } from "lucide-react";
import { useDashboard } from "@/lib/data/store";
import type { Video } from "@/lib/data/types";
import DownloadButton from "./DownloadButton";
import { freeVideoState, versions } from "./freeVideo";
import ReviseForm from "./ReviseForm";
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
  const ready = mine.filter((v) => v.isTrial && v.status === "ready" && v.hasPreview).sort((a, b) => a.createdAt - b.createdAt);
  const left = d.account.freeVideos;
  const chain = versions(mine, video);
  const numberOf = (v: Video) => {
    const all = versions(mine, v);
    return all.length > 1 ? all.findIndex((x) => x.id === v.id) + 1 : 0;
  };
  const canChange = state === "ready" && left > 0 && ready.some((v) => v.id === video.id);
  const allUsed = state === "ready" && chain.length > 1 && !canChange;
  const changeFailed = state === "ready" && mine.some((v) => v.parentId === video.id && (v.status === "failed" || v.status === "refunded"));
  // In the sheet the link takes over the sheet's history entry (replace).
  const upgrade = (replace?: boolean) => !hasPlan && <Link href="/app/upgrade" replace={replace} className="btn btn-block">Post daily. See plans</Link>;
  const text =
    state === "making" && chain.length > 1 ? [`Making version ${chain.length}`, "This usually takes a few minutes. You can close this page, it will be here when you're back."]
    : state === "failed" ? ["Your free video didn't work out", "You got it back, so nothing was used. Open your game in Studio and press Film in the app to try again."]
    : state === "ready" ? (ready.length
      ? [ready.length === 1 ? "Your free video is ready" : "Your free videos are ready", "Watch and download them here for 7 days."]
      : ["Your free videos were removed", "We keep free videos for 7 days after they are made."])
    : video.status === "validating"
      ? ["We're editing your free video", "This usually takes a few minutes. You can close this page, the video will be here when you're back."]
      : ["We're filming your free video", "Keep Roblox Studio and the app open on your PC. Editing starts right after, and takes a few minutes."];
  return (
    <section aria-labelledby="free-h" className="anim-in mb-6 rounded-[20px] border border-line bg-surface p-5">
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
              <span className="min-w-0 flex-1 basis-[200px] wrap-anywhere font-semibold">
                {numberOf(v) > 0 && <span className="block text-xs text-muted">Version {numberOf(v)}</span>}
                {v.hookText || "Free video"}
              </span>
              <button type="button" className="btn btn-quiet" aria-label={`Watch: ${v.hookText}`} onClick={() => setOpen(v)}><Play size={16} fill="currentColor" aria-hidden /> Watch</button>
              <DownloadButton video={v} />
            </li>
          ))}
        </ul>
      )}
      {changeFailed && <p role="alert" className="mt-3 text-sm font-semibold">We couldn&apos;t make that change. Nothing was used up, so you can try again.</p>}
      {canChange && <div className="mt-4"><ReviseForm key={video.id} videoId={video.id} label={`Make version ${chain.length + 1}`} /></div>}
      {allUsed && (
        <div className="mt-4 flex flex-col gap-2">
          {!hasPlan && <Link href="/app/upgrade" className="btn btn-block self-start">Make the next one with a plan</Link>}
          {!!d.notes?.length && <p className="wrap-anywhere text-sm text-muted">We remember what you told us: {d.notes.slice(0, 3).map((n) => n.text).join("; ")}</p>}
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p className="min-w-0 flex-1 basis-[260px] text-sm text-muted">
          Free videos are download only and have a watermark. {hasPlan ? "" : "Posting to TikTok, Shorts and Reels, without the watermark, needs a plan. "}
          {left > 0 && state === "ready" && !ready.length && <strong className="font-semibold text-text">{left} free {left === 1 ? "video" : "videos"} left: press Film in the app to make the next one.</strong>}
        </p>
        {!allUsed && upgrade()}
      </div>
      {open && (
        <Overlay side="sheet" label="Your free video" onClose={() => setOpen(null)}>
          {(close) => (
            <div className="flex flex-col items-center gap-5 p-5">
              <div className="flex w-full items-center justify-between">
                <h2 className="font-display text-lg font-extrabold">Your free video</h2>
                <button type="button" onClick={close} aria-label="Close" className="btn btn-quiet size-9 !p-0"><X size={16} aria-hidden /></button>
              </div>
              <div className="w-full max-w-[300px] overflow-hidden rounded-[20px] border border-line"><VideoPlayer video={open} /></div>
              <div className="flex flex-wrap justify-center gap-3"><DownloadButton video={open} />{upgrade(true)}</div>
            </div>
          )}
        </Overlay>
      )}
    </section>
  );
}
