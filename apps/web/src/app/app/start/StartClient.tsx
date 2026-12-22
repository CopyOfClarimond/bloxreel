"use client";

import { Check, Clapperboard, Download, Gamepad2, Monitor } from "lucide-react";
import { useState } from "react";
import ObStyles, { btn, card } from "@/components/onboarding/Styles";
import { usePoll } from "@/components/dash/usePoll";
import { DOWNLOAD_URL } from "@/components/onboarding/mock";
import { useDevice } from "@/components/onboarding/useDevice";
import { useDashboard } from "@/lib/data/store";
import { isDemo } from "@/lib/env";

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
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState<"" | "ok" | "failed">("");
  const steps = [
    { Icon: Download, text: "Download the app" },
    { Icon: Gamepad2, text: "Open your game in Studio" },
    { Icon: Clapperboard, text: "Get your 3 free videos" },
  ];

  async function send() {
    setState("sending");
    try {
      const r = await fetch("/api/send-download-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}", // the server mails the signed-in address
      });
      if (!r.ok) {
        const e = ((await r.json().catch(() => null)) as { error?: string } | null)?.error;
        setErr(r.status === 429 ? "You already got this email 3 times today. Check your spam folder or copy the link." : r.status === 401 ? "Your sign-in ended. Reload the page and sign in again." : r.status >= 502 && e ? e : "Could not send it. Try again or copy the link.");
      }
      setState(r.ok ? "sent" : "error");
    } catch {
      setErr("No connection. Check your internet and try again.");
      setState("error");
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(location.origin + DOWNLOAD_URL);
      setCopied("ok");
      setTimeout(() => setCopied(""), 1800);
    } catch {
      setCopied("failed"); // clipboard blocked: show the link so it can be copied by hand
    }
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
          {state === "error" && "Try again"}
          {state === "idle" && "Email me the link"}
        </button>
        {state === "error" && (
          <p role="alert" className="text-center text-[14px] text-red-300">
            {err}
          </p>
        )}
        <button type="button" className={btn} onClick={copy}>
          {copied === "ok" ? "Copied" : "Copy link"}
        </button>
        {copied === "failed" && (
          <p role="status" className="select-all break-all text-center text-[13px] text-muted">
            {location.origin + DOWNLOAD_URL}
          </p>
        )}
        {state !== "error" && <p className="break-all text-center text-[13px] text-muted">We&apos;ll send it to {email}.</p>}
      </div>
      <p className="mt-5 text-center text-[13px] text-muted">For Windows 10 and 11.</p>
    </div>
  );
}

function Desktop() {
  const [simulated, setLinked] = useState(false);
  const d = useDashboard();
  const linked = isDemo ? simulated : d.account.devicesLinked > 0;
  usePoll(!linked);
  return (
    <div>
      <h1 className="font-display text-[32px] font-black leading-tight text-text">Head to your PC</h1>
      <p className="mt-3 text-[16px] text-muted">Install the app, and it makes your first video for you.</p>
      {/* Placeholder installer path; the real signed build is published in the desktop step. */}
      <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3">
        <a href={DOWNLOAD_URL} className="ob-cta">
          <Download size={20} aria-hidden strokeWidth={3} />
          Download for Windows
        </a>
        <span className="whitespace-nowrap text-[14px] tabular-nums text-muted">≈ 100 MB</span>
      </div>

      <ol className="mt-10 space-y-4">
        <li className={`${card} p-5`}>
          <p className="text-[16px] font-semibold">
            <span className="mr-2 tabular-nums text-muted">1</span>Run the installer
          </p>
        </li>
        <li className={`${card} p-5`}>
          <p className="text-[16px] font-semibold">
            <span className="mr-2 tabular-nums text-muted">2</span>The app opens and asks to link: approve in your browser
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
              PC linked. Open your game in Studio, then press Film in the app.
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
