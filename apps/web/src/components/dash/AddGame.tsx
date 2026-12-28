"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { gameLimitText, upgradeHref } from "@/lib/data/plan";
import { useDashboard } from "@/lib/data/store";
import { parsePlaceId } from "./AddGameParse";
import Overlay from "./Overlay";
import { useSlide } from "./useSlide";
import { useBusy } from "./ui";

function Steps({ close }: { close: (leaving?: unknown) => void }) {
  const d = useDashboard();
  const router = useRouter();
  const [busy, run] = useBusy();
  const [step, setStep] = useState(0);
  const [link, setLink] = useState("");
  const [touched, setTouched] = useState(false);
  const [name, setName] = useState("My game");
  const [owns, setOwns] = useState(false);
  const slide = useSlide<HTMLDivElement>(step);

  const placeId = parsePlaceId(link);
  const dupe = placeId && d.games.some((g) => g.placeId === placeId);
  const linkErr = !link.trim() ? "Paste your game's link." : !placeId ? "That doesn't look like a Roblox game link. Use roblox.com/games/<number>." : dupe ? "That game is already added." : null;

  const next = (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!linkErr) setStep(1);
  };
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!placeId || !owns || !name.trim()) return;
    void run(async () => {
      const id = await d.addGame(name.trim(), placeId);
      close(true);
      router.replace(`/app/games/${id}/approve`); // takes over the sheet's history entry
    }).catch(() => undefined); // the store already showed why in a toast; the form stays filled in
  };

  const full = gameLimitText(d.account.plan, d.games.length); // the server decides; this saves filling in the form for nothing
  if (full)
    return (
      <div className="p-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-xl font-extrabold">Add a game</h2>
          <button type="button" aria-label="Close" onClick={close} className="btn btn-quiet size-9 !p-0"><X size={16} aria-hidden /></button>
        </div>
        <p className="mt-4 text-sm">{full}</p>
        <p className="mt-2 text-sm text-muted">All your games share the videos of your plan.</p>
        <Link href={upgradeHref(d.account.plan)} replace data-autofocus onClick={close} className="btn btn-block mt-5 w-full">See plans</Link>
      </div>
    );

  return (
    <div className="p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-xl font-extrabold">Add a game</h2>
        <button type="button" aria-label="Close" onClick={close} className="btn btn-quiet size-9 !p-0"><X size={16} aria-hidden /></button>
      </div>
      <p className="mt-1 text-sm text-muted">Step {step + 1} of 2</p>
      <div ref={slide} className="mt-5">
        {step === 0 ? (
          <form onSubmit={next} noValidate className="flex flex-col gap-3">
            <label htmlFor="ag-link" className="text-sm font-semibold">Roblox game link</label>
            <input
              id="ag-link" data-autofocus className="field" placeholder="https://www.roblox.com/games/123456789" value={link}
              onChange={(e) => setLink(e.target.value)} onBlur={() => setTouched(true)}
              aria-invalid={touched && !!linkErr} aria-describedby="ag-link-msg" autoComplete="off" inputMode="url"
            />
            <p id="ag-link-msg" role={touched && linkErr ? "alert" : undefined} className={`min-h-5 text-xs tabular-nums ${touched && linkErr ? "text-red-700" : "text-muted"}`}>
              {touched && linkErr ? linkErr : placeId && !dupe ? `Place id: ${placeId}` : "A numeric place id works too."}
            </p>
            <button type="submit" className="btn btn-block self-end">Next</button>
          </form>
        ) : (
          <form onSubmit={add} className="flex flex-col gap-4">
            <p className="text-sm text-muted tabular-nums">Place id: {placeId}</p>
            <label htmlFor="ag-name" className="text-sm font-semibold">Game name</label>
            <input id="ag-name" data-autofocus className="field -mt-2" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} required />
            <label className="flex items-start gap-2.5 text-sm">
              <input type="checkbox" checked={owns} onChange={(e) => setOwns(e.target.checked)} required className="mt-0.5 size-4" />
              Confirm you own or may promote this game
            </label>
            <div className="flex justify-between gap-3">
              <button type="button" className="btn btn-quiet" onClick={() => setStep(0)}>Back</button>
              <button type="submit" className="btn btn-block" disabled={!owns || !name.trim() || busy}>{busy ? "Adding…" : "Add game"}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export default function AddGame({ onClose }: { onClose: () => void }) {
  return (
    <Overlay side="sheet" label="Add a game" onClose={onClose}>
      {(close) => <Steps close={close} />}
    </Overlay>
  );
}
