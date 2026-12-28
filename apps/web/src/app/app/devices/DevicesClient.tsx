"use client";

import { Monitor } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ErrorState, ListSkeleton } from "@/components/dash/ui";
import ObStyles, { btn, btnDanger, card } from "@/components/onboarding/Styles";
import { clearDashCache } from "@/lib/data/cache";
import { useDashboard } from "@/lib/data/store";
import { isDemo } from "@/lib/env";
import { revokeDevice } from "./actions";

const seen = (t: number) => (t ? new Date(t).toLocaleString("en-US", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "never");

export default function DevicesClient() {
  const d = useDashboard();
  const [gone, setGone] = useState<string[]>([]);
  const devices = d.devices.filter((x) => !gone.includes(x.id));
  const [confirm, setConfirm] = useState<string | null>(null); // device id, or "all"

  const [pending, start] = useTransition();

  const revoke = (id: string) =>
    start(async () => {
      const r = await revokeDevice(id).catch(() => null);
      if (!r?.ok) return void toast.error(r?.error ?? "Couldn't reach the server. Nothing changed.");
      if (id === "all" && !isDemo) {
        clearDashCache();
        return location.assign("/login");
      }
      setGone((g) => [...g, ...(id === "all" ? devices.map((x) => x.id) : [id])]);
      setConfirm(null);
      toast.success(id === "all" ? "Signed out everywhere" : "PC removed. Its app is signed out.");
      d.reload(true);
    });

  if (d.status === "error") return <ErrorState onRetry={d.reload} what="your devices" />;

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-10">
      <ObStyles />
      <h1 className="font-display text-[28px] font-black">Devices</h1>
      <p className="mt-2 text-[15px] text-muted">PCs linked to your account.</p>

      {d.status === "loading" ? (
        <div className="mt-8"><ListSkeleton rows={2} /></div>
      ) : devices.length === 0 ? (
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
            {devices.map((x) => (
              <li key={x.id} className={`${card} flex flex-wrap items-center justify-between gap-3 p-4`}>
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/10">
                    <Monitor size={22} aria-hidden />
                  </span>
                  <p className="min-w-0 wrap-anywhere text-[15px] font-semibold">
                    {x.name}
                    <span className="block text-[13px] font-normal text-muted">
                      Last seen <span suppressHydrationWarning>{seen(x.lastSeenAt)}</span>
                    </span>
                  </p>
                </div>
                {confirm === x.id ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] text-muted">Revoke? The app on this PC signs out.</span>
                    <button type="button" className={btnDanger} disabled={pending} autoFocus onClick={() => revoke(x.id)}>
                      {pending ? "Revoking…" : "Revoke"}
                    </button>
                    <button type="button" className={btn} onClick={() => setConfirm(null)}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button type="button" className={btn} aria-label={`Revoke ${x.name}`} onClick={() => setConfirm(x.id)}>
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
                <button type="button" className={btnDanger} disabled={pending} autoFocus onClick={() => revoke("all")}>
                  {pending ? "Signing out…" : "Sign out everywhere"}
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
