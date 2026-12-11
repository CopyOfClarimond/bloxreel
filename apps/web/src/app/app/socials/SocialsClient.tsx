"use client";

import { siInstagram, siTiktok, siYoutube } from "simple-icons";
import { useState } from "react";
import ObStyles, { btn, btnDanger, btnSolid, card } from "@/components/onboarding/Styles";
import type { Platform, Social, SocialStatus } from "@/components/onboarding/mock";
import { isDemo } from "@/lib/env";

const ICON = { youtube: siYoutube, tiktok: siTiktok, instagram: siInstagram };
const STATUS: Record<SocialStatus, { text: string; cls: string }> = {
  connected: { text: "Connected", cls: "text-emerald-400" },
  reconnect: { text: "Needs reconnect", cls: "text-amber-300" },
  none: { text: "Not connected", cls: "text-muted" },
};

const NOTICE: Record<string, string> = {
  demo: "Demo mode: no real account was connected.",
  denied: "Connection cancelled. Nothing was changed.",
  connect_failed: "Could not connect that account. Try again.",
  bad_state: "Could not connect that account. Try again.",
  unknown_platform: "Could not connect that account. Try again.",
};

export default function SocialsClient({ initial, connected, error }: { initial: Social[]; connected?: string; error?: string }) {
  const [rows, setRows] = useState(initial);
  const [confirm, setConfirm] = useState<Platform | null>(null);
  const [failed, setFailed] = useState(false);
  const notice = failed
    ? "Could not disconnect. Try again."
    : error
      ? (NOTICE[error] ?? NOTICE.connect_failed)
      : connected === "demo"
        ? NOTICE.demo
        : connected
          ? `${rows.find((x) => x.platform === connected)?.label ?? "Account"} connected.`
          : null;

  const disconnect = async (p: Platform) => {
    setFailed(false);
    if (!isDemo) {
      const res = await fetch(`/api/social/${p}/disconnect`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
      if (!res?.ok) {
        setFailed(true);
        return;
      }
    }
    set(p, "none");
  };

  const set = (p: Platform, status: SocialStatus) => {
    setRows((r) => r.map((x) => (x.platform === p ? { ...x, status, handle: status === "none" ? null : (x.handle ?? `@${p}-demo`) } : x)));
    setConfirm(null);
  };

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-10">
      <ObStyles />
      <h1 className="font-display text-[28px] font-black">Socials</h1>
      <p className="mt-2 text-[15px] text-muted">Where your approved videos get posted.</p>
      {notice && (
        <p role="status" className="mt-4 rounded-xl border border-line px-4 py-3 text-[14px]">
          {notice}
        </p>
      )}
      <ul className="mt-8 space-y-3">
        {rows.map((s) => {
          const st = STATUS[s.status];
          const label = s.status === "reconnect" ? "Reconnect" : "Connect";
          return (
            <li key={s.platform} className={`${card} p-4`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/10">
                    <svg viewBox="0 0 24 24" width={22} height={22} fill="#fff" aria-hidden>
                      <path d={ICON[s.platform].path} />
                    </svg>
                  </span>
                  <p className="text-[15px] font-semibold">
                    {s.label}
                    <span className="block text-[13px] font-normal text-muted">{s.handle ?? "Not connected"}</span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-[13px] font-semibold ${st.cls}`}>{st.text}</span>
                  {s.status !== "connected" && (
                    // Real: Zernio's connect page, then back through /callback. Demo flips the mock state.
                    <a
                      href={`/api/social/${s.platform}/connect`}
                      className={s.status === "none" ? btnSolid : btn}
                      onClick={(e) => {
                        if (isDemo) {
                          e.preventDefault();
                          set(s.platform, "connected");
                        }
                      }}
                    >
                      {label}
                    </a>
                  )}
                  {s.status !== "none" && confirm !== s.platform && (
                    <button type="button" className={btnDanger} onClick={() => setConfirm(s.platform)}>
                      Disconnect
                    </button>
                  )}
                </div>
              </div>
              {confirm === s.platform && (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  <span className="text-[13px] text-muted">Scheduled posts for this platform pause.</span>
                  <button type="button" className={btnDanger} onClick={() => void disconnect(s.platform)}>
                    Disconnect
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
    </div>
  );
}
