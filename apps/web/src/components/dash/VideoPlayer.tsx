"use client";

import { useState } from "react";
import { Pause, Play } from "lucide-react";
import { getPreviewUrlAction } from "@/lib/data/server";
import { isDemo } from "@/lib/env";
import VideoThumb from "./VideoThumb";

/** The thumbnail with a Play button. Play swaps in the real file (a short-lived link); demo mode only runs the progress bar. */
export default function VideoPlayer({ video }: { video: { id: string; hookText: string; durationS: number; hasPreview: boolean } }) {
  const [src, setSrc] = useState("");
  const [state, setState] = useState<"idle" | "loading" | "playing" | "error">("idle");
  const [err, setErr] = useState("");

  const play = async () => {
    if (isDemo) return setState((s) => (s === "playing" ? "idle" : "playing"));
    setState("loading");
    const r = await getPreviewUrlAction(video.id).catch(() => null);
    if (r?.ok) {
      setSrc(r.url);
      return setState("playing");
    }
    setErr(r?.error ?? "Couldn't reach the server.");
    setState("error");
  };

  if (src && state === "playing")
    return (
      <video
        src={src} controls autoPlay playsInline aria-label={`Video: ${video.hookText}`} className="aspect-[9/16] w-full bg-[#000] object-contain"
        onError={() => {
          setErr("The video stopped loading."); // the link lasts 15 minutes: Play asks for a new one
          setState("error");
        }}
      />
    );

  if (!isDemo && !video.hasPreview)
    return (
      <VideoThumb id={video.id} hookText={video.hookText}>
        <p className="absolute inset-x-2 bottom-2 rounded-[10px] bg-[#000]/80 px-2 py-1.5 text-center text-xs text-[#fff]">No preview for this video</p>
      </VideoThumb>
    );

  const playing = state === "playing";
  return (
    <VideoThumb id={video.id} hookText={video.hookText}>
      <button
        type="button" onClick={() => void play()} disabled={state === "loading"} aria-label={playing ? "Pause preview" : "Play preview"}
        className="absolute inset-0 grid w-full place-items-center bg-[#000]/10 focus-visible:!outline-[#fff]"
      >
        <span className={`grid size-14 place-items-center rounded-full bg-[#000]/60 text-[#fff] backdrop-blur-sm ${state === "loading" ? "animate-pulse" : ""}`}>
          {playing ? <Pause size={22} fill="currentColor" aria-hidden /> : <Play size={22} fill="currentColor" aria-hidden className="translate-x-[2px]" />}
        </span>
      </button>
      {playing && <span aria-hidden className="absolute inset-x-0 bottom-0 h-1 origin-left bg-[#fff]/80" style={{ animation: `bar ${video.durationS}s linear forwards` }} />}
      {state === "error" && <p role="alert" className="pointer-events-none absolute inset-x-2 bottom-2 rounded-[10px] bg-[#000]/80 px-2 py-1.5 text-center text-xs text-[#fecaca]">{err} Press play to try again.</p>}
    </VideoThumb>
  );
}
