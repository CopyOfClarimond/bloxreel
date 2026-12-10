"use client";

import { Check, Clapperboard, Download, Gamepad2, Monitor } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import ObStyles, { btn, card } from "@/components/onboarding/Styles";
import { DOWNLOAD_URL } from "@/components/onboarding/mock";
import { isDemo } from "@/lib/env";

const mq = () => window.matchMedia("(pointer: coarse)");
const subscribe = (cb: () => void) => {
  const m = mq();
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
// null on the server and during hydration: render a reserved-height shell so nothing shifts.
const useDevice = () =>
  useSyncExternalStore<"mobile" | "desktop" | null>(subscribe, () => (mq().matches ? "mobile" : "desktop"), () => null);

export default function StartClient({ email }: { email: string }) {
  const device = useDevice();
  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-10 md:py-14">
      <ObStyles />
      <div className="min-h-[560px]" aria-busy={device === null}>
        {device === "mobile" && <Mobile email={email} />}
        {device === "desktop" && <Desktop />}
      </div>
    </div>
  );
}

function Mobile({ email }: { email: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [copied, setCopied] = useState(false);
  const steps = [
    { Icon: Download, text: "Download the app" },
    { Icon: Gamepad2, text: "Open your game in Studio" },
    { Icon: Clapperboard, text: "Get your free video" },
  ];

  async function send() {
    setState("sending");
    try {
      const r = await fetch("/api/send-download-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: isDemo ? "you@studio.com" : email }),
      });
      setState(r.ok ? "sent" : "error");
    } catch {
      setState("error");
    }
  }

  async function copy() {
    await navigator.clipboard?.writeText(location.origin + DOWNLOAD_URL).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div>
      <Monitor size={40} aria-hidden className="ob-bob mb-5 text-muted" />
      <h1 className="font-display text-[28px] font-black leading-tight text-text">Your videos are made on your PC</h1>
      <p className="mt-3 text-[16px] text-muted">We play your game in Roblox Studio and record it, so it runs where Studio runs.</p>
      <ol className="mt-7 space-y-3">
        {steps.map(({ Icon, text }, i) => (
          <li key={text} className={`${card} ob-rise flex items-center gap-4 p-4`} style={{ animationDelay: `${i * 40}ms` }}>
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/10">
              <Icon size={22} aria-hidden />
            </span>
            <span className="text-[16px] font-semibold">
              <span className="mr-2 tabular-nums text-muted">{i + 1}</span>
              {text}
            </span>
          </li>
        ))}
      </ol>
      <div className="mt-8 flex flex-col gap-3">
        <button type="button" className="ob-cta" onClick={send} disabled={state === "sending" || state === "sent"}>
          {state === "sending" && "Sending…"}
          {state === "sent" && (
            <>
              <Check size={18} aria-hidden className="ob-pop" strokeWidth={4} />
              Sent ✓ Check your inbox
            </>
          )}
          {state === "error" && "Retry"}
          {state === "idle" && "Email me the link"}
        </button>
        {state === "error" && (
          <p role="alert" className="text-center text-[14px] text-red-300">
            Could not send it. Try again.
          </p>
        )}
        <button type="button" className={btn} onClick={copy}>
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
      <p className="mt-5 text-center text-[13px] text-muted">Windows 10/11. Mac coming soon.</p>
    </div>
  );
}

function Ring({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`ob-ring pointer-events-none absolute inset-0 rounded-md border-2 border-sky-300 ${className}`} />;
}

function Desktop() {
  const [linked, setLinked] = useState(false);
  return (
    <div>
      <h1 className="font-display text-[32px] font-black leading-tight text-text">Head to your PC</h1>
      <p className="mt-3 text-[16px] text-muted">Install the app, and it makes your first video for you.</p>
      {/* Placeholder installer path; the real signed build is published in the desktop step. */}
      <a href={DOWNLOAD_URL} className="ob-cta mt-6">
        <Download size={20} aria-hidden strokeWidth={3} />
        Download for Windows
      </a>
      <span className="ml-4 text-[14px] tabular-nums text-muted">≈ 10 MB</span>

      <ol className="mt-10 space-y-4">
        <li className={`${card} p-5`}>
          <p className="text-[16px] font-semibold">
            <span className="mr-2 tabular-nums text-muted">1</span>Run the installer
          </p>
        </li>
        <li className={`${card} p-5`}>
          <p className="text-[16px] font-semibold">
            <span className="mr-2 tabular-nums text-muted">2</span>If Windows shows &ldquo;Windows protected your PC&rdquo;: click <b>More info</b>, then <b>Run anyway</b>
          </p>
          <div aria-hidden className="mt-4 overflow-hidden rounded-lg border border-line bg-[#1f5aa6] text-white">
            <div className="p-5">
              <p className="text-[17px] font-semibold">Windows protected your PC</p>
              <p className="mt-2 text-[12px] text-white/80">Microsoft Defender SmartScreen prevented an unrecognized app from starting.</p>
              <span className="relative mt-3 inline-block px-1 py-0.5 text-[12px] font-semibold underline">
                More info
                <Ring />
              </span>
            </div>
            <div className="flex justify-end gap-2 bg-black/20 p-3">
              <span className="relative rounded-sm bg-white px-4 py-1.5 text-[12px] font-semibold text-black">
                Run anyway
                <Ring />
              </span>
              <span className="rounded-sm border border-white/60 px-4 py-1.5 text-[12px] font-semibold">Don&apos;t run</span>
            </div>
          </div>
        </li>
        <li className={`${card} p-5`}>
          <p className="text-[16px] font-semibold">
            <span className="mr-2 tabular-nums text-muted">3</span>The app opens and asks to link: approve in your browser
          </p>
        </li>
      </ol>

      <div role="status" className={`${card} mt-6 flex items-center justify-between gap-3 p-4`}>
        <span className="flex items-center gap-3 text-[15px] font-semibold">
          {linked ? (
            <>
              <span className="ob-pop grid h-6 w-6 place-items-center rounded-full bg-emerald-400 text-black">
                <Check size={14} strokeWidth={4} aria-hidden />
              </span>
              PC linked ✓
            </>
          ) : (
            <>
              <span aria-hidden className="ob-dot h-2.5 w-2.5 rounded-full bg-white" />
              Waiting for your PC…
            </>
          )}
        </span>
        {isDemo && !linked && (
          <button type="button" className="text-[13px] text-muted underline [@media(hover:hover)]:hover:text-text" onClick={() => setLinked(true)}>
            Simulate link
          </button>
        )}
      </div>
    </div>
  );
}
