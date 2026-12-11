"use client";

import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Gift, Info } from "lucide-react";
import Turnstile from "@/components/Turnstile";
import { EVENTS, track } from "@/lib/analytics";
import { DELETED_MSG } from "@/lib/deletedMsg";
import { isDemo, publicEnv } from "@/lib/env";
import { safeNext } from "@/lib/safeNext";
import { createBrowserSupabase } from "@/lib/supabase/client";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PLANS: Record<string, string> = { starter: "Starter", pro: "Pro" };
const MSG_LIMIT = "Too many tries. Wait a minute and try again.";
const MSG_GENERIC = "Something went wrong. Try again.";
const CARD = "w-full max-w-[420px] rounded-[20px] border border-line bg-surface p-8";

export function AuthSkeleton() {
  return <div aria-hidden className={`${CARD} relative h-[560px]`} />;
}

function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export default function AuthCard({ mode }: { mode: "signup" | "login" }) {
  const signup = mode === "signup";
  const params = useSearchParams();
  const plan = PLANS[params.get("plan") ?? ""];
  const next = safeNext(params.get("next"));
  const router = useRouter();
  const supabase = useMemo(() => createBrowserSupabase(), []);
  const captcha = useRef("");
  const [captchaKey, setCaptchaKey] = useState(0);
  const [sendErr, setSendErr] = useState<{ text: string; retry?: () => void } | null>(
    params.get("error") === "deleted" ? { text: DELETED_MSG } : null,
  );
  const [codeErr, setCodeErr] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(false);
  const [step, setStep] = useState<"email" | "code">("email");
  const [leaving, setLeaving] = useState(false);
  const [digits, setDigits] = useState<string[]>(Array(6).fill(""));
  const [checking, setChecking] = useState(false);
  const [codeShake, setCodeShake] = useState(false);
  const [seconds, setSeconds] = useState(30);
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  // live copy: fast typing fires several events before React re-renders
  const live = useRef<string[]>(digits);

  // focus the first empty box on entering the code step and after a check (boxes are disabled while checking)
  useEffect(() => {
    if (step !== "code" || checking) return;
    const k = live.current.findIndex((d) => !d);
    boxes.current[k < 0 ? 5 : k]?.focus();
  }, [step, checking]);

  useEffect(() => {
    if (step !== "code" || seconds <= 0) return;
    const t = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [step, seconds]);

  const wrongCode = () => {
    setChecking(false);
    setCodeErr(true);
    setCodeShake(true);
    live.current = Array(6).fill("");
    setDigits(live.current);
  };

  const verify = async (code: string) => {
    setChecking(true);
    setNotice(false);
    setCodeErr(false);
    if (!supabase) {
      await new Promise((r) => setTimeout(r, 600));
      if (code === "000000") return wrongCode();
      setChecking(false);
      return setNotice(true);
    }
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code, type: "email" });
    if (error) return wrongCode();
    if (signup) track(EVENTS.signup_completed, { method: "otp" });
    router.replace(next); // stays "checking" so the boxes remain locked during the redirect
  };

  const update = (next: string[]) => {
    live.current = next;
    setDigits(next);
    if (next.every(Boolean)) verify(next.join(""));
  };

  const onDigit = (i: number, raw: string) => {
    const typed = raw.replace(/\D/g, "");
    const next = [...live.current];
    if (!typed) {
      next[i] = "";
      return update(next);
    }
    // a box can receive several digits at once (OS code autofill, typing into a filled box)
    const add = typed.length > 1 && typed.startsWith(next[i]) && next[i] ? typed.slice(1) : typed;
    let j = i;
    for (const ch of add) {
      if (j > 5) break;
      next[j++] = ch;
    }
    update(next);
    boxes.current[Math.min(j, 5)]?.focus();
  };

  const onKey = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !digits[i] && i > 0) boxes.current[i - 1]?.focus();
  };

  const onPaste = (e: ClipboardEvent) => {
    e.preventDefault();
    const d = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (!d) return;
    update(Array.from({ length: 6 }, (_, i) => d[i] ?? ""));
    boxes.current[Math.min(d.length, 5)]?.focus();
  };

  const backToEmail = () => {
    setStep("email");
    live.current = Array(6).fill("");
    setDigits(live.current);
    setChecking(false);
    setNotice(false);
    setCodeErr(false);
    setSendErr(null);
  };

  const validate = () => {
    const msg = EMAIL_RE.test(email.trim()) ? "" : "Enter a valid email address.";
    setError(msg);
    return !msg;
  };

  // Same outcome for known and unknown emails on login (no account enumeration).
  const sendCode = async (): Promise<"ok" | "limited" | "error"> => {
    if (!supabase) {
      await new Promise((r) => setTimeout(r, 600));
      return "ok";
    }
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        shouldCreateUser: signup,
        captchaToken: captcha.current || undefined,
        emailRedirectTo: `${publicEnv.NEXT_PUBLIC_SITE_URL}/auth/callback`,
      },
    });
    if (!error) return "ok";
    if (error.status === 429 || error.code?.startsWith("over_")) return "limited";
    if (!signup && (error.code === "otp_disabled" || /signups not allowed/i.test(error.message))) return "ok";
    return "error";
  };

  const send = async () => {
    setBusy(true);
    setNotice(false);
    setSendErr(null);
    const r = await sendCode();
    captcha.current = ""; // tokens are single-use
    setCaptchaKey((k) => k + 1);
    setBusy(false);
    if (r === "limited") return setSendErr({ text: MSG_LIMIT });
    if (r === "error") return setSendErr({ text: MSG_GENERIC, retry: send });
    setSeconds(30);
    if (step === "code") return;
    setLeaving(true);
    setTimeout(() => {
      setLeaving(false);
      setStep("code");
    }, 180);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!validate()) return setShake(true);
    void send();
  };

  const google = async () => {
    if (!supabase) return setNotice(true);
    // Google's client isn't set up in Supabase yet; the button stays but says so. Set NEXT_PUBLIC_GOOGLE_CLIENT_ID to turn it on.
    if (!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID) return setSendErr({ text: "Google sign-in is coming soon. Use your email for now." });
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${publicEnv.NEXT_PUBLIC_SITE_URL}/auth/callback` },
    });
    if (error) setSendErr({ text: MSG_GENERIC, retry: google });
  };

  return (
    <div className={`${CARD} relative`}>
      <style>{`@keyframes auth-shake{0%,100%{transform:translateX(0)}20%{transform:translateX(-6px)}40%{transform:translateX(6px)}60%{transform:translateX(-6px)}80%{transform:translateX(6px)}}.auth-shake{animation:auth-shake 300ms}@keyframes auth-out{to{transform:translateX(-24px);opacity:0}}@keyframes auth-in{from{transform:translateX(24px);opacity:0}}.auth-out{animation:auth-out 180ms ease-out forwards}.auth-in{animation:auth-in 180ms ease-out}@media (prefers-reduced-motion:reduce){.auth-shake,.auth-out,.auth-in{animation:none}}`}</style>
      {isDemo && (
        <span className="absolute right-5 top-5 rounded-md border border-line px-1.5 text-[10px] font-extrabold uppercase tracking-[.12em] text-muted">
          Demo
        </span>
      )}
      <Turnstile key={captchaKey} onToken={(t) => (captcha.current = t)} />
      {step === "email" ? (
      <div className={leaving ? "auth-out" : undefined}>
      <h1 className="font-display text-[28px] font-black text-white">{signup ? "Get your free video" : "Welcome back"}</h1>
      <p className="mt-2 text-[15px] text-muted">
        {signup ? "Create your account. No credit card needed." : "Sign in to manage your games and videos."}
      </p>
      {signup && plan && (
        <p className="mt-4 inline-flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-[13px] text-white">
          <Gift size={14} aria-hidden />
          You picked {plan}. Your first video is still free.
        </p>
      )}

      <button
        type="button"
        onClick={() => void google()}
        className="mt-6 flex h-12 w-full items-center justify-center gap-2.5 rounded-xl bg-white text-[15px] font-bold text-black transition-transform duration-150 active:scale-[.97]"
      >
        <GoogleG />
        Continue with Google
      </button>

      <div className="my-5 flex items-center gap-3 text-[12px] text-muted">
        <span className="h-px flex-1 bg-line" />
        or
        <span className="h-px flex-1 bg-line" />
      </div>

      <form noValidate onSubmit={submit}>
        <label htmlFor={`${mode}-email`} className="text-[13px] font-semibold text-white">
          Email
        </label>
        <input
          id={`${mode}-email`}
          type="email"
          autoComplete="email"
          placeholder="you@studio.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onBlur={validate}
          aria-invalid={!!error}
          aria-describedby={`${mode}-email-err`}
          onAnimationEnd={() => setShake(false)}
          className={`mt-2 h-12 w-full rounded-xl border border-line bg-black/40 px-4 text-[15px] text-white outline-none placeholder:text-[#8A8A93] focus:ring-2 focus:ring-white/40 ${shake ? "auth-shake" : ""}`}
        />
        <p id={`${mode}-email-err`} aria-live="polite" className="mt-1.5 min-h-[20px] text-[13px] text-[#FCA5A5]">
          {error}
        </p>
        <button type="submit" disabled={busy} className="cta cta-lg cta-primary mt-3 w-full disabled:opacity-70">
          <span aria-hidden className="cta-gloss" />
          <span aria-hidden className="cta-sheen">
            <i />
          </span>
          <span className="cta-label">{busy ? "Sending..." : "Email me a code"}</span>
        </button>
      </form>
      </div>
      ) : (
        <div className="auth-in">
          <h1 className="font-display text-[28px] font-black text-white">Check your email</h1>
          <p className="mt-2 text-[15px] text-muted">
            We sent an email to <span className="break-all font-semibold text-white">{email.trim()}</span>. Click the link in it, or type the code if it has one.
          </p>
          <div className={`mt-6 flex gap-2 ${codeShake ? "auth-shake" : ""}`} onPaste={onPaste} onAnimationEnd={() => setCodeShake(false)}>
            {digits.map((d, i) => (
              <input
                key={i}
                ref={(el) => void (boxes.current[i] = el)}
                value={d}
                disabled={checking}
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                autoComplete={i === 0 ? "one-time-code" : "off"}
                aria-label={`Digit ${i + 1}`}
                onChange={(e) => onDigit(i, e.target.value)}
                onKeyDown={(e) => onKey(i, e)}
                className="h-14 w-12 rounded-xl border border-line bg-black/40 text-center font-display text-[24px] font-black text-white tabular-nums outline-none focus:ring-2 focus:ring-white/40"
              />
            ))}
          </div>
          <p aria-live="polite" className="mt-3 min-h-[20px] text-[13px] text-muted">
            {checking ? "Checking..." : codeErr ? "That code didn't work. Check it or resend." : ""}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px]">
            <button
              type="button"
              disabled={seconds > 0}
              onClick={() => void send()}
              className="font-semibold tabular-nums text-white disabled:text-muted"
            >
              {seconds > 0 ? `Resend in ${seconds}s` : "Resend code"}
            </button>
            <button type="button" onClick={backToEmail} className="text-muted underline">
              Use a different email
            </button>
          </div>
        </div>
      )}

      {notice && (
        <p className="mt-4 flex items-start gap-2.5 rounded-xl border border-line p-3 text-[14px] text-white">
          <Info size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>
            Sign-in isn&apos;t connected yet. It goes live with the app.{" "}
            <Link href="/app" className="font-semibold underline">
              Continue to the demo dashboard →
            </Link>
          </span>
        </p>
      )}
      {sendErr && (
        <p role="alert" className="mt-4 flex items-start gap-2.5 rounded-xl border border-line p-3 text-[14px] text-[#FCA5A5]">
          <Info size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>
            {sendErr.text}
            {sendErr.retry && (
              <>
                {" "}
                <button type="button" onClick={sendErr.retry} className="font-semibold text-white underline">
                  Retry
                </button>
              </>
            )}
          </span>
        </p>
      )}

      <p className="mt-6 text-[13px] text-muted">
        {signup ? (
          <>
            Already have an account?{" "}
            <Link href="/login" className="text-white underline">
              Log in
            </Link>
          </>
        ) : (
          <>
            New here?{" "}
            <Link href="/signup" className="text-white underline">
              Get your free video
            </Link>
          </>
        )}
      </p>
      {signup && (
        <p className="mt-2 text-[12px] text-muted">
          By continuing you agree to our{" "}
          <Link href="/terms" className="underline">
            Terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy" className="underline">
            Privacy Policy
          </Link>
          .
        </p>
      )}
    </div>
  );
}
