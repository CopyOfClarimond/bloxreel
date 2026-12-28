"use client";

import gsap from "gsap";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { cancelPlan, changePlan, pausePlan, sendFeedback } from "@/app/app/billing/actions";
import { arrowKeys } from "@/lib/arrowKeys";
import { PLAN_IDS, PLANS, learns } from "@bloxreel/shared";
import { gamesText } from "@/lib/data/plan";
import { isDemo } from "@/lib/env";
import { MOCK_BILLING, type BillingData } from "./mock";

type Reason = "busy" | "expensive" | "views" | "feature" | "other";
const REASONS: [Reason, string][] = [
  ["busy", "Too busy / not using it"],
  ["expensive", "Too expensive"],
  ["views", "Not getting views"],
  ["feature", "Missing a feature"],
  ["other", "Something else"],
];

const card = "rounded-[20px] border border-line bg-surface p-6";
const ring = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
const btn = `inline-flex items-center justify-center rounded-xl border border-line px-4 py-2.5 text-sm font-semibold transition-[transform,opacity] duration-150 active:scale-[0.97] disabled:opacity-40 [@media(hover:hover)]:hover:bg-white/5 ${ring}`;

export default function CancelFlow({ data }: { data?: BillingData }) {
  const B = data ?? MOCK_BILLING;
  const [step, setStep] = useState<1 | 2 | 3>(B.state === "ending" ? 3 : 1);
  const [reason, setReason] = useState<Reason | null>(null);
  const [note, setNote] = useState("");
  const [months, setMonths] = useState<1 | 2 | 3>(1);
  const [msg, setMsg] = useState("");
  const [kept, setKept] = useState(false); // an offer was taken: no second tap on it
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const dir = useRef(1);
  const moved = useRef(false);

  const go = (s: 1 | 2 | 3) => {
    dir.current = s > step ? 1 : -1;
    moved.current = true;
    setStep(s);
    setMsg("");
    setKept(false);
  };

  useEffect(() => {
    if (moved.current) box.current?.focus({ preventScroll: true }); // the button that had focus is gone
    if (!box.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gsap.fromTo(box.current, { x: 32 * dir.current, opacity: 0 }, { x: 0, opacity: 1, duration: 0.18, ease: "power2.out" });
  }, [step]);

  // "Too expensive" on the cheapest plan has nothing cheaper to offer: pausing costs nothing.
  const smaller = B.plan && !B.noDown ? PLAN_IDS[PLAN_IDS.indexOf(B.plan) - 1] : undefined;
  const want = reason === "expensive" && !smaller ? "busy" : (reason ?? "other");
  const paused = B.state === "paused" || B.state === "pausing";
  const r = paused && (want === "busy" || want === "expensive") ? "other" : want; // already paused: no second pause, no plan switch
  const offline = { ok: false, error: "Couldn't reach the server. Nothing was changed. Try again." } as const;
  const offer = (work: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) =>
    start(async () => {
      const x = await work().catch(() => offline);
      setKept(x.ok);
      setMsg(x.ok ? done + (isDemo ? " (demo)" : "") : x.error);
    });
  const cancel = () =>
    start(async () => {
      const res = await cancelPlan({ reason: reason ?? undefined, note: note || undefined }).catch(() => offline);
      if (res.ok) go(3);
      else setMsg(res.error);
    });
  const resume = B.resumeIn[months - 1];
  const cancelAnyway = (
    <button type="button" disabled={pending} onClick={cancel} className={`${btn} border-transparent text-muted underline underline-offset-4`}>
      {pending ? "One moment…" : "Cancel anyway"}
    </button>
  );

  return (
    <div className="mx-auto max-w-xl px-4 py-8">
      <div ref={box} tabIndex={-1} className={`${card} outline-none`}>
        {step === 1 && (
          <>
            <h1 className="font-display text-2xl font-extrabold">What&apos;s the main reason?</h1>
            <div role="radiogroup" onKeyDown={arrowKeys} aria-label="Main reason" className="mt-5 flex flex-col gap-2">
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
                {reason === "expensive" && B.noDown && B.plan && B.plan !== PLAN_IDS[0] && (
                  <p className="mt-2 text-sm text-muted">You paid for {PLANS[B.plan].label} until {B.renews}. You can switch to a smaller plan in the last month.</p>
                )}
                <div role="radiogroup" onKeyDown={arrowKeys} aria-label="Pause length" className="mt-4 inline-flex rounded-xl border border-line p-1">
                  {([1, 2, 3] as const).map((m) => (
                    <button key={m} type="button" role="radio" aria-checked={months === m} onClick={() => setMonths(m)} className={`rounded-lg px-5 py-2 text-sm font-semibold ${ring} ${months === m ? "bg-white/10" : "text-muted"}`}>
                      {m} {m === 1 ? "month" : "months"}
                    </button>
                  ))}
                </div>
                <p className="mt-3 text-sm text-muted">No charge on {B.renews}. Your plan starts again, and you&apos;re charged, on {resume}. We&apos;ll email you 3 days before.</p>
                <div className="mt-4">
                  <button type="button" disabled={pending || kept} onClick={() => offer(() => pausePlan({ months }), `Your plan pauses on ${B.renews}. It starts again, and you're charged, on ${resume}.`)} className={btn}>
                    Pause {months} {months === 1 ? "month" : "months"}
                  </button>
                </div>
              </>
            )}
            {r === "expensive" && smaller && (
              <>
                <h1 className="font-display text-2xl font-extrabold">Switch to {PLANS[smaller].label} for ${B.yearly ? `${PLANS[smaller].priceYearlyUsd} a year` : `${PLANS[smaller].priceMonthlyUsd} a month`}</h1>
                <p className="mt-2 text-sm text-muted">
                  {PLANS[smaller].videosPerMonth} videos a month, {gamesText(PLANS[smaller].maxGames).toLowerCase()}, {PLANS[smaller].revisions} {PLANS[smaller].revisions === 1 ? "change" : "changes"} per video, {PLANS[smaller].postsPerDay} {PLANS[smaller].postsPerDay === 1 ? "post" : "posts"} a day per game{PLANS[smaller].learns ? "" : ", no learning from your stats and no weekly ideas"}{PLANS[smaller].ownIdeas ? "" : ", no own ideas"}. The switch is right away and free. You keep the videos you have left this month and pay the new price from {B.renews}.
                </p>
                <button type="button" disabled={pending || kept} onClick={() => offer(() => changePlan({ plan: smaller }), `You're on ${PLANS[smaller].label} now.`)} className={`${btn} mt-4`}>
                  Switch to {PLANS[smaller].label}
                </button>
              </>
            )}
            {r === "views" && (
              <>
                <h1 className="font-display text-2xl font-extrabold">See what&apos;s working first</h1>
                <p className="mt-2 text-sm text-muted">{learns(B.plan) ? "Every batch tries new hooks and styles and learns from your posts." : "Every batch tries new hooks and styles."} Each game&apos;s What&apos;s working tab shows the results so far.</p>
                <Link href="/app" className={`${btn} mt-4`}>Go to my games</Link>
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
                <button type="button" disabled={pending || kept || !note.trim()} onClick={() => offer(() => sendFeedback({ reason: reason ?? "other", note }), "Thanks, we got it. Your plan stays on.")} className={btn}>
                  Send and keep my plan
                </button>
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
              {B.state === "paused" ? "Your plan has ended." : <>Your plan ends on {B.renews}.</>} You won&apos;t be charged again. Posts that are already scheduled still go out. Your games, settings and lessons stay in your account until you delete it.
            </p>
            <Link href="/app" className={`${btn} mt-5`}>Back to dashboard</Link>
          </>
        )}
      </div>
    </div>
  );
}
