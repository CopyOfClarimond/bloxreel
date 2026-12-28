"use client";

import Link from "next/link";
import { siInstagram, siTiktok, siYoutube } from "simple-icons";
import { useState } from "react";
import ObStyles, { btn, btnDanger, btnSolid, card } from "@/components/onboarding/Styles";
import type { Platform, Social, SocialStatus } from "@/components/onboarding/mock";
import { useDashboard } from "@/lib/data/store";
import { isDemo } from "@/lib/env";

const ICON = { youtube: siYoutube, tiktok: siTiktok, instagram: siInstagram };
const STATUS: Record<SocialStatus, { text: string; cls: string }> = {
  connected: { text: "Connected", cls: "text-emerald-800" },
  reconnect: { text: "Needs reconnect", cls: "text-amber-800" },
  none: { text: "Not connected", cls: "text-muted" },
};

const NOTICE: Record<string, string> = {
  demo: "Demo mode: no real account was connected.",
  denied: "Connection cancelled. Nothing was changed.",
  connect_failed: "Could not connect that account. Try again.",
  paused: "Connecting accounts is paused for a moment. Try again soon.",
  unavailable: "Connecting accounts isn't available right now. Try again soon.",
  too_many: "Too many tries in a short time. Try again in an hour.",
  needs_studio: "A second set of accounts needs Studio.",
  same_account: "That account is already in your other set. On the platform itself, log in to the account you want here, then connect again.",
  already_connected: "That platform is already connected. Disconnect it first to use another account.",
  needs_plan: "Pick a plan first, then connect your accounts. Just paid? Give it a minute and try again.",
  bad_state: "Could not connect that account. Try again.",
  unknown_platform: "Could not connect that account. Try again.",
};

type Props = { initial: Social[]; connected?: string; connectedSet?: 1 | 2; error?: string; available: boolean; unlocked: boolean; /** sets in the plan */ sets: number };
type Key = `${Platform}-${1 | 2}`;
const keyOf = (s: Pick<Social, "platform" | "set">): Key => `${s.platform}-${s.set}`;

export default function SocialsClient({ initial, connected, connectedSet = 1, error, available, unlocked, sets }: Props) {
  const [rows, setRows] = useState(initial);
  const [confirm, setConfirm] = useState<Key | null>(null);
  const { reload, games } = useDashboard();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  // Set 2 without Studio shows only while something is still connected there.
  const shown = ([1, 2] as const).filter((n) => n <= sets || rows.some((r) => r.set === n && r.status !== "none"));
  const label = (p: string) => rows.find((x) => x.platform === p)?.label ?? "Account";
  // The callback says "connected" when any account is live, so check the one the user asked for.
  const [arrived] = useState(() => initial.find((x) => x.platform === connected && x.set === connectedSet)?.status === "connected");
  const notice = done
    ? done
    : error
      ? (NOTICE[error] ?? NOTICE.connect_failed)
      : connected === "demo"
        ? NOTICE.demo
        : connected
          ? arrived ? `${label(connected)} connected.` : NOTICE.connect_failed
          : null;

  const disconnect = async (s: Social) => {
    const p = s.platform;
    setBusy(true);
    if (!isDemo) {
      const res = await fetch(`/api/social/${p}/disconnect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accountId: s.id }) }).catch(() => null);
      if (!res?.ok) {
        setBusy(false);
        setDone(res?.status === 429 ? "Too many changes in a short time. Try again in an hour." : "Could not disconnect. Try again.");
        return;
      }
    }
    put(s, "none");
    setBusy(false);
    setDone(`${label(p)} disconnected.`);
    reload(true); // game pages read the connection from the dashboard data
  };

  const put = (s: Social, status: SocialStatus) => {
    setRows((r) => r.map((x) => (keyOf(x) === keyOf(s) ? { ...x, status, handle: status === "none" ? null : (x.handle ?? `@${s.platform}-demo`) } : x)));
    setConfirm(null);
  };

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-10">
      <ObStyles />
      <h1 className="font-display text-[28px] font-black">Socials</h1>
      <p className="mt-2 text-[15px] text-muted">Where your approved videos get posted.</p>
      {!available && (
        <p role="status" className="mt-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-[14px] text-amber-800">
          Connecting accounts isn&apos;t switched on yet. You can still make and approve videos.
        </p>
      )}
      {available && !unlocked && (
        <div className={`${card} mt-4 flex flex-wrap items-center justify-between gap-3 p-4`}>
          <p className="min-w-0 flex-1 basis-[260px] text-[14px] text-muted">
            <strong className="block text-[15px] text-text">Connect your accounts once you have a plan</strong>
            Posting needs a plan or a video pack, so there is nothing to connect yet. You can make, watch and download your free videos first.
          </p>
          <Link href="/app/upgrade" className={btnSolid}>See plans</Link>
        </div>
      )}
      {notice && (
        <p role="status" className="mt-4 rounded-xl border border-line px-4 py-3 text-[14px]">
          {notice}
        </p>
      )}
      {shown.map((n) => (
      <section key={n} aria-labelledby={shown.length > 1 ? `set-${n}` : undefined} className="mt-8">
      {shown.length > 1 && (
        <>
          <h2 id={`set-${n}`} className="font-display text-xl font-extrabold">Set {n}</h2>
          <p className="mb-3 mt-1 text-[13px] text-muted">
            {n > sets
              ? "Your plan has one set now. Games can't post here any more. Disconnect these accounts, or go back to Studio."
              : `Games that post here: ${games.filter((g) => g.settings.socialSet === n).map((g) => g.name).join(", ") || "none"}. Change it in a game's settings.`}
          </p>
        </>
      )}
      <ul className="space-y-3">
        {rows.filter((s) => s.set === n).map((s) => {
          const st = STATUS[s.status];
          const key = keyOf(s);
          const action = s.status === "reconnect" ? "Reconnect" : "Connect";
          return (
            <li key={key} className={`${card} p-4`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/10">
                    <svg viewBox="0 0 24 24" width={22} height={22} fill="#fff" aria-hidden>
                      <path d={ICON[s.platform].path} />
                    </svg>
                  </span>
                  <p className="text-[15px] font-semibold">
                    {s.label}
                    <span className="block wrap-anywhere text-[13px] font-normal text-muted">{s.handle ?? "Not connected"}</span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-[13px] font-semibold ${st.cls}`}>{st.text}</span>
                  {s.status !== "connected" && available && unlocked && n <= sets && (
                    // Real: Zernio's connect page, then back through /callback. Demo flips the mock state.
                    <a
                      aria-label={`${action} ${s.label}${shown.length > 1 ? `, set ${n}` : ""}`}
                      href={`/api/social/${s.platform}/connect?set=${n}`}
                      className={s.status === "none" ? btnSolid : btn}
                      onClick={(e) => {
                        if (isDemo) {
                          e.preventDefault();
                          put(s, "connected");
                        }
                      }}
                    >
                      {action}
                    </a>
                  )}
                  {s.status !== "none" && confirm !== key && (
                    <button type="button" aria-label={`Disconnect ${s.label}${shown.length > 1 ? `, set ${n}` : ""}`} className={btnDanger} onClick={() => setConfirm(key)}>
                      Disconnect
                    </button>
                  )}
                </div>
              </div>
              {confirm === key && (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  <span className="text-[13px] text-muted">Posts scheduled on this account pause. The views and stats we saved for it, and lessons based on them, are deleted for good. Your posts stay up.</span>
                  <button type="button" className={btnDanger} disabled={busy} autoFocus onClick={() => void disconnect(s)}>
                    {busy ? "Disconnecting…" : "Disconnect"}
                  </button>
                  <button type="button" className={btn} onClick={() => setConfirm(null)}>
                    Cancel
                  </button>
                </div>
              )}
              {s.note && <p className="mt-3 text-[13px] text-muted">{s.note}</p>}
              <details className="mt-3 text-[13px] text-muted">
                <summary className="cursor-pointer select-none [@media(hover:hover)]:hover:text-text">What we can do</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {s.uses.map((u) => (
                    <li key={u}>{u}</li>
                  ))}
                </ul>
              </details>
            </li>
          );
        })}
      </ul>
      </section>
      ))}
      {unlocked && sets < 2 && (
        <p className="mt-6 text-[14px] text-muted">
          Want separate channels for another game? Studio has 2 sets of accounts. <Link href="/app/billing#plan" className="font-semibold text-text underline underline-offset-2">See plans</Link>
        </p>
      )}
    </div>
  );
}
