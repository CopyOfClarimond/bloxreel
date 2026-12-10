"use client";

import { Monitor } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import ObStyles, { btn, btnDanger, card } from "@/components/onboarding/Styles";
import { MOCK_DEVICES } from "@/components/onboarding/mock";

export default function DevicesClient() {
  const [devices, setDevices] = useState(MOCK_DEVICES);
  const [confirm, setConfirm] = useState<string | null>(null); // device id, or "all"

  const revoke = (id: string) => {
    setDevices((d) => d.filter((x) => x.id !== id));
    setConfirm(null);
  };

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-10">
      <ObStyles />
      <h1 className="font-display text-[28px] font-black">Devices</h1>
      <p className="mt-2 text-[15px] text-muted">PCs linked to your account.</p>

      {devices.length === 0 ? (
        <div className={`${card} mt-8 flex flex-col items-center p-10 text-center`}>
          <Monitor size={40} aria-hidden className="ob-bob text-muted" />
          <p className="mt-4 text-[16px] font-semibold">No PC linked yet</p>
          <Link href="/app/start" className="ob-cta mt-6">
            Link your PC
          </Link>
        </div>
      ) : (
        <>
          <ul className="mt-8 space-y-3">
            {devices.map((d) => (
              <li key={d.id} className={`${card} flex flex-wrap items-center justify-between gap-3 p-4`}>
                <div className="flex items-center gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/10">
                    <Monitor size={22} aria-hidden />
                  </span>
                  <p className="text-[15px] font-semibold">
                    {d.name}
                    <span className="block text-[13px] font-normal text-muted">
                      {d.os} · Last seen {d.lastSeen}
                    </span>
                  </p>
                </div>
                {confirm === d.id ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] text-muted">Revoke? The app on this PC signs out.</span>
                    <button type="button" className={btnDanger} onClick={() => revoke(d.id)}>
                      Revoke
                    </button>
                    <button type="button" className={btn} onClick={() => setConfirm(null)}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button type="button" className={btn} onClick={() => setConfirm(d.id)}>
                    Revoke
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-8 border-t border-line pt-6">
            {confirm === "all" ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] text-muted">Every PC and browser signs out.</span>
                <button type="button" className={btnDanger} onClick={() => { setDevices([]); setConfirm(null); }}>
                  Sign out everywhere
                </button>
                <button type="button" className={btn} onClick={() => setConfirm(null)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button type="button" className={btnDanger} onClick={() => setConfirm("all")}>
                Sign out everywhere
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
