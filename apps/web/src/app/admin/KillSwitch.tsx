"use client";

import { useState } from "react";
import { setKillSwitch } from "./actions";
import type { KillState } from "@/lib/admin/mock";
import { btn, Card } from "./ui";

const opts: { v: KillState; label: string; confirm?: string }[] = [
  { v: "off", label: "Off" },
  { v: "batches", label: "Stop new batches", confirm: "Stop new batches? No new video batches start." },
  { v: "signups", label: "Stop sign-ups", confirm: "Stop sign-ups? New accounts are blocked." },
  { v: "all", label: "Stop everything", confirm: "Stop everything? New batches, sign-ups and posting pause." },
];

export default function KillSwitch({ initial, bySpend }: { initial: KillState; bySpend: boolean }) {
  const [state, setState] = useState(initial);
  const [pending, setPending] = useState<KillState | null>(null);

  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(bySpend); // any click by a person makes it theirs

  async function apply(v: KillState) {
    const prev = state;
    setState(v);
    setPending(null);
    setBusy(true);
    const r = await setKillSwitch({ state: v }).catch(() => ({ ok: false, message: "Couldn't reach the server. Nothing changed." }));
    setBusy(false);
    setNote(r.message);
    if (!r.ok) setState(prev);
    else setAuto(false);
  }
  const p = opts.find((o) => o.v === pending);

  return (
    <Card>
      <h2 className="text-balance text-lg font-semibold">Kill switch</h2>
      <div role="group" aria-label="Kill switch" className="mt-3 inline-flex flex-wrap gap-1 rounded-xl border border-line p-1">
        {opts.map((o) => (
          <button
            key={o.v}
            disabled={busy}
            aria-pressed={state === o.v}
            // the active stop again = saved as yours, so it does not end by itself
            onClick={() => (o.v === state ? (o.v === "off" ? setPending(null) : apply(o.v)) : o.confirm ? setPending(o.v) : apply(o.v))}
            className={`rounded-lg px-3 py-1.5 text-sm transition-colors duration-150 ${
              state === o.v ? (o.v === "off" ? "bg-accent text-accent-ink" : "bg-red-700 text-[#fff]") : "text-muted [@media(hover:hover)]:hover:text-text"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
      {auto && <p className="mt-2 text-sm text-muted">Set by the spend check. It ends by itself at 00:00 UTC. Click it again to keep it on.</p>}
      <p role="status" className="mt-2 min-h-5 text-sm text-muted">{note}</p>
      {p && (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm">
          <span>{p.confirm}</span>
          <button className={btn} onClick={() => apply(p.v)}>Confirm</button>
          <button className={btn} onClick={() => setPending(null)}>Cancel</button>
        </div>
      )}
    </Card>
  );
}
