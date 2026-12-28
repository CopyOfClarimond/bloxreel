"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { planLabel, type AdminUserRow } from "@/lib/admin/mock";
import { grantVideos, refundLastVideo, setBlocked, type Result } from "../actions";
import { btn } from "../ui";

export default function UserSheet({ user, onClose, onBlocked }: { user: AdminUserRow; onClose: () => void; onBlocked: (b: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [res, setRes] = useState<Result | null>(null);
  const [n, setN] = useState("5");
  const [reason, setReason] = useState("");
  const [confirmBlock, setConfirmBlock] = useState(false);
  const blocked = user.status === "blocked";

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const raf = requestAnimationFrame(() => setShown(true));
    ref.current?.querySelector<HTMLElement>("button, input")?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onClose();
      if (e.key !== "Tab" || !ref.current) return;
      const f = [...ref.current.querySelectorAll<HTMLElement>("button:not(:disabled), input, textarea")];
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", key);
    return () => { cancelAnimationFrame(raf); document.removeEventListener("keydown", key); prev?.focus(); };
  }, [onClose]);

  async function run(name: string, fn: () => Promise<Result>, after?: () => void) {
    setBusy(name); setRes(null);
    const r = await fn().catch((): Result => ({ ok: false, message: "Couldn't reach the server. Check before trying again." }));
    setRes(r); setBusy(null);
    if (!r.ok) return;
    if (name === "grant") setReason(""); // the required reason is empty again, so a second click can't grant twice
    after?.();
  }

  const rows: [string, string][] = [
    ["Plan", planLabel(user.plan)], ["Status", user.status.replace("_", " ")], ["Videos this month", String(user.videos)],
    ["AI spend this month", `$${user.spend.toFixed(2)}`], ["Joined", user.joined], ["Strikes", String(user.strikes)],
  ];

  return (
    <div className="fixed inset-0 z-40">
      <div className={`absolute inset-0 bg-[#0b2540]/50 transition-opacity duration-200 motion-reduce:transition-none ${shown ? "opacity-100" : "opacity-0"}`} onClick={onClose} />
      <div
        ref={ref}
        data-lenis-prevent
        role="dialog"
        aria-modal="true"
        aria-label={`User ${user.email}`}
        className={`absolute right-0 top-0 h-full w-full max-w-md overflow-y-auto border-l border-line bg-surface p-6 transition-transform duration-200 motion-reduce:transition-none ${shown ? "translate-x-0" : "translate-x-full"}`}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="min-w-0 wrap-anywhere text-balance text-lg font-semibold">{user.email}</h2>
          <button className={btn} onClick={onClose} aria-label="Close"><X size={16} aria-hidden /></button>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-y-2 text-sm">
          {rows.map(([k, v]) => (<div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="tabular-nums capitalize">{v}</dd></div>))}
        </dl>

        <form
          className="mt-6 space-y-2 border-t border-line pt-4"
          onSubmit={(e) => { e.preventDefault(); run("grant", () => grantVideos({ userId: user.id, n, reason })); }}
        >
          <h3 className="font-medium">Grant videos</h3>
          <div className="flex gap-2">
            <input type="number" min={1} max={100} required value={n} onChange={(e) => setN(e.target.value)} aria-label="Number of videos" className="w-20 rounded-lg border border-line bg-bg px-2 py-1.5 text-sm tabular-nums" />
            <input required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" aria-label="Reason" className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-2 py-1.5 text-sm" />
          </div>
          <button className={btn} disabled={!!busy}>{busy === "grant" ? "Granting..." : "Grant"}</button>
        </form>

        <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-4">
          <button className={btn} disabled={!!busy} onClick={() => run("refund", () => refundLastVideo({ userId: user.id }))}>{busy === "refund" ? "Refunding..." : "Refund last video"}</button>
          {confirmBlock ? (
            <>
              <button className={`${btn} border-red-400/50 text-red-700`} disabled={!!busy} onClick={() => { setConfirmBlock(false); run("block", () => setBlocked({ userId: user.id, blocked: !blocked }), () => onBlocked(!blocked)); }}>Confirm {blocked ? "unblock" : "block"}</button>
              <button className={btn} onClick={() => setConfirmBlock(false)}>Cancel</button>
            </>
          ) : (
            <button className={btn} disabled={!!busy} onClick={() => setConfirmBlock(true)}>{blocked ? "Unblock" : "Block"}</button>
          )}
        </div>
        <p role="status" aria-live="polite" className={`mt-3 min-h-5 text-sm ${res && !res.ok ? "text-red-700" : "text-muted"}`}>{res?.message}</p>
      </div>
    </div>
  );
}
