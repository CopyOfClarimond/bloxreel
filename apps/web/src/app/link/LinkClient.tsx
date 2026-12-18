"use client";

import { Check, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import ObStyles, { btn, card } from "@/components/onboarding/Styles";
import { decideDevice } from "./actions";

type View = "ask" | "approved" | "denied" | "bad";
const MSG = { limit: "Too many tries. Wait a minute and retry.", unavailable: "Linking is not switched on yet." };

export default function LinkClient({ code, deviceName }: { code: string | null; deviceName: string }) {
  const [view, setView] = useState<View>(code ? "ask" : "bad");
  const [err, setErr] = useState("");
  const [choice, setChoice] = useState<boolean | null>(null);
  const [pending, start] = useTransition();

  const decide = (approve: boolean) => {
    setChoice(approve);
    setErr("");
    start(async () => {
      const r = await decideDevice(code!, approve).catch(() => null);
      if (!r) return setErr("Couldn't reach the server. Check your connection and try again.");
      if (r.ok) return setView(approve ? "approved" : "denied");
      if (r.error === "invalid") return setView("bad");
      if (r.error === "auth") return location.assign(`/login?next=${encodeURIComponent(`/link?code=${code}`)}`);
      setErr(MSG[r.error]);
    });
  };

  return (
    <div aria-live="polite" className={`${card} w-full max-w-[440px] p-8 text-center`}>
      <ObStyles />
      {view === "ask" && (
        <>
          <h1 className="font-display text-[24px] font-black leading-tight">Link this PC to your account?</h1>
          <p className="mt-2 text-[15px] text-muted">{deviceName}</p>
          <p className="mt-6 text-[13px] text-muted">Check this code matches the app:</p>
          <p className="mt-2 font-mono text-[40px] font-bold tabular-nums tracking-[0.12em]">{code}</p>
          <p className="mt-4 text-[13px] text-muted">Only approve if you just opened the BloxReel app on your own PC. Got this link from someone else? Press Not me.</p>
          {err && (
            <p role="alert" className="mt-4 text-[14px] text-red-300">
              {err}
            </p>
          )}
          <div className="mt-7 flex flex-col gap-3">
            <button type="button" className="ob-cta" disabled={pending} onClick={() => decide(true)}>
              {pending && choice ? "Linking…" : "Approve"}
            </button>
            <button type="button" className={btn} disabled={pending} onClick={() => decide(false)}>
              {pending && choice === false ? "Blocking…" : "Not me"}
            </button>
          </div>
        </>
      )}
      {view === "approved" && (
        <>
          <span className="ob-pop mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-400 text-black">
            <Check size={30} strokeWidth={4} aria-hidden />
          </span>
          <h1 className="mt-5 font-display text-[24px] font-black">Done. Go back to the app.</h1>
        </>
      )}
      {view === "denied" && (
        <>
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-white/10">
            <X size={28} aria-hidden />
          </span>
          <h1 className="mt-5 font-display text-[24px] font-black">Not linked</h1>
          <p className="mt-2 text-[15px] text-muted">That PC was not given access. You can close this tab.</p>
        </>
      )}
      {view === "bad" && (
        <>
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-amber-400/15 text-amber-300">
            <TriangleAlert size={28} aria-hidden />
          </span>
          <h1 className="mt-5 font-display text-[24px] font-black">This code does not work</h1>
          <p className="mt-2 text-[15px] text-muted">It was already used, has expired or is mistyped. Open the app again to get a new code.</p>
          <Link href="/app" className={`${btn} mt-6`}>
            Go to the dashboard
          </Link>
        </>
      )}
    </div>
  );
}
