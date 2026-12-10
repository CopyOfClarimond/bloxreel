"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { Check } from "lucide-react";
import { FORMATS } from "@bloxreel/shared";
import { useDashboard, useGameData } from "@/lib/data/store";
import type { TikTokPrivacy, TiktokOpts } from "@/lib/data/types";
import { reducedMotion } from "@/lib/motion";
import { flyTo } from "./flight";
import Overlay from "./Overlay";
import { DEFAULT_TIKTOK, PrivacySelect } from "./TikTokSection";
import VideoSheet from "./VideoSheet";
import VideoThumb from "./VideoThumb";
import { ErrorState, Skeleton, useBusy } from "./ui";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function CaughtUp() {
  return (
    <div className="anim-in flex flex-col items-center gap-4 rounded-[20px] border border-line bg-surface px-6 py-16 text-center shadow-card">
      <div aria-hidden className="relative h-28 w-40">
        <span className="bob absolute bottom-0 left-2 size-14 rounded-[10px] border-[3px] border-black bg-sky-400" />
        <span className="bob absolute bottom-0 right-2 size-14 rounded-[10px] border-[3px] border-black bg-pink-400" style={{ animationDelay: "-0.8s" }} />
        <span className="sway absolute bottom-12 left-1/2 grid size-16 -translate-x-1/2 place-items-center rounded-[12px] border-[3px] border-black bg-yellow-300 text-black">
          <Check size={34} strokeWidth={4} />
        </span>
      </div>
      <h2 className="font-display text-2xl font-black">All caught up</h2>
      <p className="text-sm text-muted">Next batch: make videos from the desktop app.</p>
    </div>
  );
}

export default function ApproveView() {
  const { gameId } = useParams<{ gameId: string }>();
  const d = useDashboard();
  const { game, awaiting } = useGameData(gameId);
  const handle = d.account.socials.find((s) => s.platform === "tiktok")?.handle ?? "@you";
  const [busy, run] = useBusy();
  const [select, setSelect] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<string[]>([]);
  const [privacy, setPrivacy] = useState<TikTokPrivacy | null>(null);
  const [prompt, setPrompt] = useState<TiktokOpts | null>(null);
  const [dismissed, setDismissed] = useState(false);

  if (d.status === "error") return <ErrorState onRetry={d.reload} what="videos" />;
  if (d.status === "loading" || !game)
    return (
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,180px)]">
        {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-[9/16] rounded-[20px] sm:w-[180px]" />)}
      </div>
    );

  const hasTt = game.platforms.includes("tiktok");
  const open = awaiting.find((v) => v.id === openId);

  async function approveWithFlight(ids: string[], opts: TiktokOpts | null) {
    const target = document.querySelector<HTMLElement>('[data-tab="scheduled"]');
    const cards = ids.map((id) => document.querySelector<HTMLElement>(`[data-card="${id}"]`)).filter((c): c is HTMLElement => !!c);
    const fly = !reducedMotion() && !!target;
    const flights = fly ? cards.slice(0, 6).map((c, i) => flyTo(c, target, i * 0.06)) : [];
    setLeaving((l) => [...l, ...ids]);
    await (fly ? Promise.all(flights) : sleep(150));
    await d.approve(ids, opts);
    setLeaving((l) => l.filter((x) => !ids.includes(x)));
    setPicked((p) => p.filter((x) => !ids.includes(x)));
    if (opts && !game!.settings.tiktok && !dismissed) setPrompt(opts);
  }

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const bulkOpts: TiktokOpts | null = hasTt ? { ...(game.settings.tiktok ?? DEFAULT_TIKTOK), privacy } : null;

  return (
    <div>
      {prompt && (
        <div role="status" className="anim-in mb-4 flex flex-wrap items-center gap-3 rounded-[16px] border border-line bg-surface px-4 py-3 text-sm">
          <span className="mr-auto font-semibold">Save these as this game&apos;s posting settings?</span>
          <button type="button" className="btn btn-quiet" onClick={() => (void d.saveSettings(game.id, { tiktok: prompt }), setPrompt(null))}>Yes, save</button>
          <button type="button" className="btn btn-quiet" onClick={() => (setPrompt(null), setDismissed(true))}>Not now</button>
        </div>
      )}

      {awaiting.length === 0 ? (
        <CaughtUp />
      ) : (
        <>
          <div className="mb-4 flex items-center justify-between">
            <p className="text-sm text-muted tabular-nums">{awaiting.length} waiting for your OK</p>
            <button type="button" className="btn btn-quiet" aria-pressed={select} onClick={() => (setSelect((s) => !s), setPicked([]))}>
              {select ? "Done" : "Select"}
            </button>
          </div>
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-[repeat(auto-fill,180px)]">
            {awaiting.map((v, i) => {
              const on = picked.includes(v.id);
              const showBox = select || on;
              return (
                <li
                  key={v.id} data-card={v.id} style={{ "--i": Math.min(i, 12), opacity: leaving.includes(v.id) ? 0 : undefined } as React.CSSProperties}
                  className={`anim-item group relative rounded-[20px] border bg-surface p-2 shadow-card transition-colors duration-150 ${on ? "border-white/50" : "border-line"}`}
                >
                  <button
                    type="button" disabled={leaving.includes(v.id)} aria-label={`${select ? "Select" : "Open"} ${v.hookText}`}
                    onClick={() => (select ? toggle(v.id) : setOpenId(v.id))}
                    className="block w-full text-left transition-transform duration-150 active:scale-[0.97]"
                  >
                    <span className="block overflow-hidden rounded-[12px]"><VideoThumb id={v.id} hookText={v.hookText} /></span>
                    <span className="mt-2 line-clamp-2 block px-1 text-sm font-semibold leading-snug">{v.hookText}</span>
                    <span className="block px-1 pb-1 text-xs tabular-nums text-muted">{FORMATS.find((f) => f.id === v.format)?.name} · {v.durationS}s</span>
                  </button>
                  <button
                    type="button" role="checkbox" aria-checked={on} aria-label={`Select ${v.hookText}`} onClick={() => toggle(v.id)}
                    className={`absolute left-3.5 top-3.5 grid size-6 place-items-center rounded-[8px] border-2 border-white/80 transition-opacity duration-150 focus-visible:opacity-100 group-hover:opacity-100 ${on ? "bg-white text-black" : "bg-black/50"} ${showBox ? "opacity-100" : "opacity-0"}`}
                  >
                    {on && <Check size={14} strokeWidth={4} aria-hidden />}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {picked.length > 0 && (
        <div role="region" aria-label="Bulk actions" className="anim-in sticky bottom-4 z-20 mx-auto mt-6 flex max-w-2xl flex-wrap items-center gap-3 rounded-[20px] border border-line bg-surface px-4 py-3 shadow-card">
          <span className="text-sm font-semibold tabular-nums">{picked.length} selected</span>
          {hasTt && (
            <label className="flex items-center gap-2 text-sm text-muted">
              Choose TikTok privacy
              <PrivacySelect id="bulk-privacy" value={privacy} onChange={setPrivacy} />
            </label>
          )}
          <button
            type="button" className="btn btn-block ml-auto" disabled={busy || (hasTt && !privacy)}
            onClick={() => run(() => approveWithFlight(picked, bulkOpts))}
          >
            Approve selected
          </button>
        </div>
      )}

      {open && (
        <Overlay side="sheet" label="Review video" onClose={() => setOpenId(null)}>
          {(close) => (
            <VideoSheet
              key={open.id} video={open} game={game} handle={handle} close={close} busyExternal={busy}
              onApprove={(o) => (close(), void run(() => approveWithFlight([open.id], o)))}
              onReject={() => void d.reject(open.id)}
            />
          )}
        </Overlay>
      )}
    </div>
  );
}
