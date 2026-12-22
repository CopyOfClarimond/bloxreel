"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Check } from "lucide-react";
import { FORMATS, LIMITS, socialSets } from "@bloxreel/shared";
import { autopilotBlocked, gameSocials, upgradeHref } from "@/lib/data/plan";
import { useDashboard, useGameData } from "@/lib/data/store";
import type { TikTokPrivacy, TiktokOpts } from "@/lib/data/types";
import { reducedMotion } from "@/lib/motion";
import { flyTo } from "./flight";
import FreeVideoCard from "./FreeVideoCard";
import { freeVideoState, hasPlan, isMaking } from "./freeVideo";
import Overlay from "./Overlay";
import { PrivacySelect, savedTiktok } from "./TikTokSection";
import VideoSheet from "./VideoSheet";
import VideoThumb from "./VideoThumb";
import { usePoll } from "./usePoll";
import { Empty, ErrorState, Skeleton, useBusy } from "./ui";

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
  const all = d.videos.filter((v) => v.gameId === gameId);
  const making = all.filter(isMaking);
  usePoll(making.length > 0, 15_000); // finished videos show up without a refresh
  const socials = game ? gameSocials(d.account, game) : [];
  const handle = socials.find((s) => s.platform === "tiktok")?.handle ?? "@you";
  const [busy, run] = useBusy();
  const [select, setSelect] = useState(false);
  const [chosen, setPicked] = useState<string[]>([]);
  const picked = chosen.filter((id) => awaiting.some((v) => v.id === id)); // a rejected video drops out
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

  // Only connected accounts can post, whatever the game's saved platforms say.
  const setLocked = game.settings.socialSet > socialSets(d.account.plan);
  const anyOn = socials.some((s) => s.connected);
  const live = setLocked ? [] : game.platforms.filter((p) => socials.some((s) => s.platform === p && s.connected));
  const hasTt = live.includes("tiktok");
  const tooMany = picked.length > LIMITS.maxBatchSize;
  const nonTrial = making.filter((v) => !v.isTrial).length;
  // Newest first from the server: a failure is news only until a newer video exists.
  const failed = all.length > 0 && all[0].status === "failed" && !all[0].isTrial;
  const open = awaiting.find((v) => v.id === openId);

  async function approveWithFlight(ids: string[], opts: TiktokOpts | null) {
    const target = document.querySelector<HTMLElement>('[data-tab="scheduled"]');
    const cards = ids.map((id) => document.querySelector<HTMLElement>(`[data-card="${id}"]`)).filter((c): c is HTMLElement => !!c);
    const fly = !reducedMotion() && !!target;
    const flights = fly ? cards.slice(0, 6).map((c, i) => flyTo(c, target, i * 0.06)) : [];
    setLeaving((l) => [...l, ...ids]);
    await (fly ? Promise.all(flights) : sleep(150));
    const done = await d.approve(ids, opts);
    setLeaving((l) => l.filter((x) => !ids.includes(x)));
    setPicked((p) => p.filter((x) => !ids.includes(x)));
    if (done.length && opts && !game!.settings.tiktok && !dismissed) setPrompt(opts);
  }

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const bulkOpts: TiktokOpts | null = hasTt ? { ...savedTiktok(game.settings.tiktok), privacy } : null;

  return (
    <div>
      <FreeVideoCard gameId={game.id} hasPlan={hasPlan(d.account)} />
      {nonTrial > 0 && <p role="status" className="mb-4 text-sm font-semibold text-muted tabular-nums">{nonTrial} {nonTrial === 1 ? "video is" : "videos are"} being made. This page updates by itself.</p>}
      {failed && <p role="status" className="mb-4 rounded-[16px] border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">Your last video didn&apos;t work out. Film it again from the app.</p>}
      {live.length === 0 && awaiting.length > 0 && (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-[16px] border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          <span className="mr-auto font-semibold">{setLocked ? "This game posts to account set 2, which needs Studio. Pick set 1 in its settings, or upgrade." : anyOn ? "Turn on a connected platform for this game to approve videos." : "Connect TikTok, YouTube or Instagram to approve videos."}</span>
          {setLocked && <Link href={upgradeHref(d.account.plan)} className="btn btn-quiet">See plans</Link>}
          <Link href={anyOn || setLocked ? `/app/games/${game.id}/settings` : "/app/socials"} className="btn btn-quiet">{anyOn || setLocked ? "Open settings" : "Connect"}</Link>
        </div>
      )}
      {game.autopilot && autopilotBlocked(game, d.account.socials) && (
        <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-[16px] border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          <span className="mr-auto font-semibold">Autopilot is waiting: choose who can see TikTok posts first.</span>
          <Link href={`/app/games/${game.id}/settings`} className="btn btn-quiet">Open settings</Link>
        </div>
      )}
      {prompt && (
        <div role="status" className="anim-in mb-4 flex flex-wrap items-center gap-3 rounded-[16px] border border-line bg-surface px-4 py-3 text-sm">
          <span className="mr-auto font-semibold">Save these as this game&apos;s posting settings?</span>
          <button type="button" className="btn btn-quiet" onClick={() => (void d.saveSettings(game.id, { tiktok: prompt }), setPrompt(null))}>Yes, save</button>
          <button type="button" className="btn btn-quiet" onClick={() => (setPrompt(null), setDismissed(true))}>Not now</button>
        </div>
      )}

      {awaiting.length === 0 ? (
        making.length || freeVideoState(all) ? null : all.length ? <CaughtUp /> : (
          <>
            <Empty title="No videos yet" text={d.account.devicesLinked ? "Open this game in Roblox Studio, then press Film in the BloxReel app." : "Videos are filmed on your PC. Get the app and link it first."} />
            {!d.account.devicesLinked && <Link href="/app/start" className="btn btn-block mx-auto mt-4 flex w-fit">Set up my PC</Link>}
          </>
        )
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
                    type="button" disabled={leaving.includes(v.id)}
                    onClick={() => (select ? toggle(v.id) : setOpenId(v.id))}
                    className="block w-full text-left transition-transform duration-150 active:scale-[0.97]"
                  >
                    <span className="block overflow-hidden rounded-[12px]"><VideoThumb id={v.id} hookText={v.hookText} /></span>
                    <span className="mt-2 line-clamp-2 block px-1 text-sm font-semibold leading-snug"><span className="sr-only">{select ? "Select" : "Open"} </span>{v.hookText}</span>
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
          {tooMany && <span role="status" className="text-sm text-amber-300">Approve up to {LIMITS.maxBatchSize} at a time.</span>}
          {hasTt && (
            <label className="flex items-center gap-2 text-sm text-muted">
              Choose TikTok privacy
              <PrivacySelect id="bulk-privacy" value={privacy} onChange={setPrivacy} />
            </label>
          )}
          <button
            type="button" className="btn btn-block ml-auto" disabled={busy || tooMany || !live.length || (hasTt && !privacy)}
            onClick={() => run(() => approveWithFlight(picked, bulkOpts))}
          >
            {busy ? "Approving…" : "Approve selected"}
          </button>
        </div>
      )}

      {open && (
        <Overlay side="sheet" label="Review video" onClose={() => setOpenId(null)}>
          {(close) => (
            <VideoSheet
              key={open.id} video={open} game={{ ...game, platforms: live }} handle={handle} close={close} busyExternal={busy}
              onApprove={(o) => (close(), void run(() => approveWithFlight([open.id], o)))}
              onReject={() => void d.reject(open.id)}
            />
          )}
        </Overlay>
      )}
    </div>
  );
}
