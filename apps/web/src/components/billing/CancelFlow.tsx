"use client";

import gsap from "gsap";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { cancelPlan, changePlan, pausePlan } from "@/app/app/billing/actions";
import { MOCK_BILLING, type BillingData } from "./mock";

type Reason = "busy" | "expensive" | "views" | "feature" | "other";
const REASONS: [Reason, string][] = [
  ["busy", "Too busy / not using it"],
  ["expensive", "Too expensive"],
  ["views", "Not getting views"],
  ["feature", "Missing a feature"],
  ["other", "Something else"],
];

const card = "rounded-[20px] border border-line bg-surface p-6 shadow-card";
const ring = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const btn = `inline-flex items-center justify-center rounded-xl border border-line px-4 py-2.5 text-sm font-semibold transition-[transform,opacity] duration-150 active:scale-[0.97] disabled:opacity-40 [@media(hover:hover)]:hover:bg-white/5 ${ring}`;

export default function CancelFlow({ data }: { data?: BillingData }) {
  const B = data ?? MOCK_BILLING;
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [reason, setReason] = useState<Reason | null>(null);
  const [note, setNote] = useState("");
  const [months, setMonths] = useState<1 | 2 | 3>(1);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const dir = useRef(1);

  const go = (s: 1 | 2 | 3) => {
    dir.current = s > step ? 1 : -1;
    setStep(s);
    setMsg("");
  };

  useEffect(() => {
    if (!box.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gsap.fromTo(box.current, { x: 32 * dir.current, opacity: 0 }, { x: 0, opacity: 1, duration: 0.18, ease: "power2.out" });
  }, [step]);

  const r = reason ?? "other";
  const cancel = () =>
    start(async () => {
      const res = await cancelPlan({ reason: reason ?? undefined, note: note || undefined });
      if (res.ok) go(3);
      else setMsg(res.error);
    });
  const cancelAnyway = (
    <button type="button" disabled={pending} onClick={cancel} className={`${btn} border-transparent text-muted underline underline-offset-4`}>
      Cancel anyway
    </button>
  );

  return (
    <div className="mx-auto max-w-xl px-4 py-8">
      <div ref={box} className={card}>
        {step === 1 && (
          <>
            <h1 className="font-display text-2xl font-extrabold">What&apos;s the main reason?</h1>
            <div role="radiogroup" aria-label="Main reason" className="mt-5 flex flex-col gap-2">
              {REASONS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={reason === id}
                  onClick={() => setReason(id)}
                  className={`rounded-2xl border px-4 py-3 text-left font-semibold transition-[transform,border-color] duration-150 active:scale-[0.99] ${ring} ${reason === id ? "border-white bg-white/5" : "border-line"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {reason === "other" && (
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={300}
                rows={3}
                placeholder="Anything to add? (optional)"
                aria-label="Anything to add (optional)"
                className={`mt-3 w-full rounded-xl border border-line bg-transparent p-3 text-sm ${ring}`}
              />
            )}
            <div className="mt-5 flex items-center justify-between">
              <button type="button" onClick={() => go(2)} className={`${btn} border-transparent text-muted`}>Skip</button>
              <button type="button" disabled={!reason} onClick={() => go(2)} className={btn}>Continue</button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <button type="button" onClick={() => go(1)} className={`${btn} -ml-2 mb-3 border-transparent px-2 text-muted`}>
              <ArrowLeft size={16} aria-hidden className="mr-1" /> Back
            </button>
            {r === "busy" && (
              <>
                <h1 className="font-display text-2xl font-extrabold">Pause instead?</h1>
                <p className="mt-2 text-sm text-muted">Your videos and lessons stay saved.</p>
                <div role="radiogroup" aria-label="Pause length" className="mt-4 inline-flex rounded-xl border border-line p-1">
                  {([1, 2, 3] as const).map((m) => (
                    <button key={m} type="button" role="radio" aria-checked={months === m} onClick={() => setMonths(m)} className={`rounded-lg px-5 py-2 text-sm font-semibold ${ring} ${months === m ? "bg-white/10" : "text-muted"}`}>
                      {m} {m === 1 ? "month" : "months"}
                    </button>
                  ))}
                </div>
                <div className="mt-4">
                  <button type="button" disabled={pending} onClick={() => start(async () => { const x = await pausePlan({ months }); setMsg(x.ok ? `Paused for ${months} month${months > 1 ? "s" : ""} (demo)` : x.error); })} className={btn}>
                    Pause {months} {months === 1 ? "month" : "months"}
                  </button>
                </div>
              </>
            )}
            {r === "expensive" && (
              <>
                <h1 className="font-display text-2xl font-extrabold">Switch to Starter $29</h1>
                <p className="mt-2 text-sm text-muted">Same 30 videos a month, no AI clips. Keep everything you have.</p>
                <button type="button" disabled={pending} onClick={() => start(async () => { const x = await changePlan({ plan: "cheap" }); setMsg(x.ok ? "Switched to Starter (demo)" : x.error); })} className={`${btn} mt-4`}>
                  Switch to Starter $29
                </button>
              </>
            )}
            {r === "views" && (
              <>
                <h1 className="font-display text-2xl font-extrabold">Next batch: 50% new experiments</h1>
                <p className="mt-2 text-sm text-muted">We try new hooks and styles on half of your next 30 videos, then keep what gets views.</p>
                <button type="button" disabled={pending} onClick={() => setMsg("Got it: next batch will test new ideas (demo)")} className={`${btn} mt-4`}>
                  Try new experiments
                </button>
              </>
            )}
            {(r === "feature" || r === "other") && (
              <>
                <h1 className="font-display text-2xl font-extrabold">Tell us what&apos;s missing</h1>
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={300}
                  rows={4}
                  aria-label="What is missing"
                  className={`mt-3 w-full rounded-xl border border-line bg-transparent p-3 text-sm ${ring}`}
                />
                <p className="mt-1 text-right text-xs text-muted tabular-nums">{note.length}/300</p>
              </>
            )}
            <p className="mt-3 min-h-5 text-sm text-muted" role="status">{msg}</p>
            <div className="mt-2 border-t border-line pt-4">{cancelAnyway}</div>
          </>
        )}

        {step === 3 && (
          <>
            <h1 className="font-display text-2xl font-extrabold">Your plan is cancelled</h1>
            <p className="mt-3 text-muted">
              Your plan ends on {B.renews}. Scheduled posts keep going until then. Everything stays saved for 90 days.
            </p>
            <Link href="/app" className={`${btn} mt-5`}>Back to dashboard</Link>
          </>
        )}
      </div>
    </div>
  );
}
