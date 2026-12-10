"use client";

import { useState } from "react";
import { Pause, Play, X } from "lucide-react";
import { FORMATS, PLATFORMS, PLATFORM_RULES, type Platform } from "@bloxreel/shared";
import { useDashboard } from "@/lib/data/store";
import type { Game, TiktokOpts, Video } from "@/lib/data/types";
import TikTokSection, { DEFAULT_TIKTOK, commercialInvalid } from "./TikTokSection";
import VideoThumb from "./VideoThumb";
import { Chip, PlatformIcon, useBusy } from "./ui";
import { useSlide } from "./useSlide";

function Counter({ n, max }: { n: number; max: number }) {
  const tone = n > max ? "text-red-400" : n >= max * 0.9 ? "text-amber-300" : "text-muted";
  return <span className={`text-xs tabular-nums ${tone}`}>{n.toLocaleString("en-US")} / {max.toLocaleString("en-US")}</span>;
}

type Field = { key: string; label: string; max: number; rows: number; platform: Platform; field?: "title" | "description" };

function fieldsFor(p: Platform): Field[] {
  const r = PLATFORM_RULES[p];
  if (p === "youtube")
    return [
      { key: "youtube.title", label: "Title", max: r.titleMax ?? 100, rows: 1, platform: p, field: "title" },
      { key: "youtube.description", label: "Description", max: r.captionMax, rows: 5, platform: p, field: "description" },
    ];
  return [{ key: p, label: "Caption", max: r.captionMax, rows: 5, platform: p }];
}

export default function VideoSheet({
  video, game, handle, close, onApprove, onReject, busyExternal,
}: {
  video: Video; game: Game; handle: string; close: () => void;
  onApprove: (o: TiktokOpts | null) => void; onReject: () => void; busyExternal: boolean;
}) {
  const d = useDashboard();
  const [busy, run] = useBusy();
  const [tab, setTab] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [tt, setTt] = useState<TiktokOpts>(() => structuredClone(game.settings.tiktok ?? DEFAULT_TIKTOK));
  const [draft, setDraft] = useState<Record<string, string>>(() => ({
    "youtube.title": video.captions.youtube.title,
    "youtube.description": video.captions.youtube.description,
    tiktok: video.captions.tiktok.caption,
    instagram: video.captions.instagram.caption,
  }));
  const body = useSlide<HTMLDivElement>(tab);
  const hasTt = game.platforms.includes("tiktok");
  const platform = PLATFORMS[tab];
  const saved = (f: Field) =>
    f.platform === "youtube" ? video.captions.youtube[f.field!] : video.captions[f.platform].caption;

  const over = PLATFORMS.some((p) => game.platforms.includes(p) && fieldsFor(p).some((f) => draft[f.key].length > f.max));
  const reason = hasTt && !tt.privacy ? "Choose who can see the TikTok first." : hasTt && commercialInvalid(tt) ? "Pick Your brand or Branded content." : over ? "A caption is over its limit." : "";
  const format = FORMATS.find((f) => f.id === video.format)?.name ?? video.format;
  const dis = busy || busyExternal;

  return (
    <div className="p-5">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-lg font-extrabold">Review video</h2>
        <button type="button" onClick={close} aria-label="Close" className="btn btn-quiet size-9 !p-0"><X size={16} aria-hidden /></button>
      </div>

      <div className="mx-auto mt-4 w-[220px] overflow-hidden rounded-[20px] border border-line shadow-card">
        <VideoThumb id={video.id} hookText={video.hookText}>
          <button
            type="button" onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause preview" : "Play preview"} aria-pressed={playing}
            className="absolute left-1/2 top-1/2 grid size-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm transition-transform duration-150 active:scale-[0.97]"
          >
            {playing ? <Pause size={22} fill="currentColor" aria-hidden /> : <Play size={22} fill="currentColor" aria-hidden className="translate-x-[2px]" />}
          </button>
          {playing && <span aria-hidden className="absolute inset-x-0 bottom-0 h-1 origin-left bg-white/80" style={{ animation: `bar ${video.durationS}s linear forwards` }} />}
        </VideoThumb>
      </div>

      <h3 className="mt-4 font-display text-xl font-black leading-tight">{video.hookText}</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        <Chip>{format}</Chip>
        <Chip>{video.durationS}s</Chip>
        {video.hasAi && <Chip>AI clips</Chip>}
      </div>

      <div role="tablist" aria-label="Captions" className="mt-5 flex gap-1 rounded-[12px] bg-white/[0.05] p-1">
        {PLATFORMS.map((p, i) => (
          <button
            key={p} type="button" role="tab" id={`cap-tab-${p}`} aria-selected={tab === i} aria-controls="cap-panel" onClick={() => setTab(i)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-[8px] px-2 py-1.5 text-xs font-semibold transition-colors duration-150 ${tab === i ? "bg-white/[0.12] text-text" : "text-muted"}`}
          >
            <PlatformIcon platform={p} size={12} /> {PLATFORM_RULES[p].label.replace(" Shorts", "").replace(" Reels", "")}
          </button>
        ))}
      </div>
      <div ref={body} id="cap-panel" role="tabpanel" aria-labelledby={`cap-tab-${platform}`} className="mt-3 flex flex-col gap-3">
        {!game.platforms.includes(platform) && <p className="text-xs text-muted">{PLATFORM_RULES[platform].label} isn&apos;t connected for this game, so this caption won&apos;t be posted.</p>}
        {fieldsFor(platform).map((f) => (
          <div key={f.key}>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor={`f-${f.key}`} className="text-sm font-semibold">{f.label}</label>
              <Counter n={draft[f.key].length} max={f.max} />
            </div>
            <textarea
              id={`f-${f.key}`} rows={f.rows} value={draft[f.key]} className="field !h-auto w-full resize-none py-2 leading-snug"
              onChange={(e) => setDraft((s) => ({ ...s, [f.key]: e.target.value }))}
              onBlur={() => draft[f.key] !== saved(f) && void d.editCaption(video.id, f.platform, draft[f.key], f.field)}
            />
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-1.5" aria-label="Hashtags">
        {video.hashtags.map((h) => <Chip key={h}>{h}</Chip>)}
        <span className="ml-1 text-xs tabular-nums text-muted">{video.hashtags.length} / {PLATFORM_RULES[platform].maxHashtags}</span>
      </div>

      {hasTt && <div className="mt-5"><TikTokSection opts={tt} onChange={setTt} handle={handle} /></div>}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-block" disabled={!!reason || dis} onClick={() => onApprove(hasTt ? tt : null)}>Approve</button>
        {!confirm ? (
          <button type="button" className="btn btn-quiet" disabled={dis} onClick={() => setConfirm(true)}>Reject</button>
        ) : (
          <span role="group" aria-label="Confirm reject" className="flex items-center gap-2 text-sm">
            Reject this video?
            <button type="button" className="btn btn-danger !h-9" disabled={dis} onClick={() => run(async () => (onReject(), close()))}>Yes, reject</button>
            <button type="button" className="btn btn-quiet !h-9" onClick={() => setConfirm(false)}>Keep</button>
          </span>
        )}
      </div>
      {reason && <p role="status" className="mt-2 text-sm text-amber-300">{reason}</p>}
    </div>
  );
}
