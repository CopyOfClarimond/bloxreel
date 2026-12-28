"use client";

import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Gift, Info } from "lucide-react";
import Turnstile from "@/components/Turnstile";
import { EVENTS, track } from "@/lib/analytics";
import { clearDashCache } from "@/lib/data/cache";
import { DELETED_MSG } from "@/lib/deletedMsg";
import { isDemo, publicEnv } from "@/lib/env";
import { NEXT_COOKIE, safeNext } from "@/lib/safeNext";
import { createBrowserSupabase } from "@/lib/supabase/client";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PLANS: Record<string, string> = { starter: "Starter", pro: "Pro", studio: "Studio" };
const MSG_LIMIT = "Too many tries. Wait a minute and try again.";
const MSG_OFFLINE = "Couldn't reach the server. Check your connection and try again.";
const MSG_GENERIC = "Something went wrong. Try again.";
const URL_ERRORS: Record<string, string> = {
  deleted: DELETED_MSG,
  callback: "That sign-in link didn't work or has expired. Enter your email to get a new one.",
};
// Phones reload the tab while the user is in their mail app, so the code step survives a refresh.
const PENDING = "bx-auth-pending";
const PENDING_MS = 10 * 60_000;
const RESEND_S = 30;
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
  // A plan picked on the pricing page goes on to the upgrade page, with its billing period.
  const picked = new URLSearchParams([...params].filter(([k]) => k === "plan" || k === "billing")).toString();
  const next = safeNext(params.get("next"), params.has("plan") ? `/app/upgrade?${picked}` : "/app");
  const supabase = useMemo(() => createBrowserSupabase(), []);
  const captcha = useRef("");
  const [captchaKey, setCaptchaKey] = useState(0);
  const [sendErr, setSendErr] = useState<{ text: string; retry?: () => void } | null>(
    Object.hasOwn(URL_ERRORS, params.get("error") ?? "") ? { text: URL_ERRORS[params.get("error")!] } : null,
  );
  const [codeErr, setCodeErr] = useState("");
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
  const [seconds, setSeconds] = useState(RESEND_S);
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  // live copy: fast typing fires several events before React re-renders
  const live = useRef<string[]>(digits);

  // Links between sign-up and log-in keep where the user was going (for example approving a PC) and the plan they picked.
  const query = new URLSearchParams([...params].filter(([k]) => ["next", "plan", "billing"].includes(k))).toString();
  const other = (path: string) => (query ? `${path}?${query}` : path);

  useEffect(() => {
    try {
      const p = JSON.parse(sessionStorage.getItem(PENDING) ?? "null") as { email: string; at: number } | null;
      if (!p || Date.now() - p.at > PENDING_MS) return;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage only exists after hydration
      setEmail(p.email);
      setSeconds(Math.max(0, RESEND_S - Math.floor((Date.now() - p.at) / 1000)));
      setStep("code");
    } catch {
      // storage blocked or broken: start at the email step
    }
  }, []);

  // Already signed in: go straight on instead of asking for a code again.
  useEffect(() => {
    void supabase?.auth.getUser().then(({ data }) => data.user && location.replace(next));
  }, [supabase, next]);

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
    setCodeErr("That code is wrong or has expired. Check it or send a new one.");
    setCodeShake(true);
    live.current = Array(6).fill("");
    setDigits(live.current);
  };

  const verify = async (code: string) => {
    setChecking(true);
    setNotice(false);
    setCodeErr("");
    if (!supabase) {
      await new Promise((r) => setTimeout(r, 600));
      if (code === "000000") return wrongCode();
      setChecking(false);
      return setNotice(true);
    }
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code, type: "email" });
    if (error) {
      const limited = error.status === 429;
      if (!limited && error.status && error.status < 500) return wrongCode();
      // not the code's fault: keep the digits so one tap retries
      setChecking(false);
      setCodeErr(limited ? MSG_LIMIT : MSG_OFFLINE);
      return;
    }
    sessionStorage.removeItem(PENDING);
    clearDashCache(); // never show the previous account's cached dashboard
    if (signup) track(EVENTS.signup_completed, { method: "otp" });
    // Full load: fresh cookies, and a bounce back to /login (deleted account) starts this card clean. Boxes stay locked meanwhile.
    location.replace(next);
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
    setCodeErr("");
    setSendErr(null);
    sessionStorage.removeItem(PENDING);
  };

  const validate = () => {
    const msg = EMAIL_RE.test(email.trim()) ? "" : "Enter a valid email address.";
    setError(msg);
    return !msg;
  };

  const rememberNext = () => {
    document.cookie = `${NEXT_COOKIE}=${encodeURIComponent(next)}; path=/auth; max-age=3600; samesite=lax`;
  };

  // Same outcome for known and unknown emails on login (no account enumeration).
  const sendCode = async (): Promise<"ok" | "limited" | "offline" | "captcha" | "error" | number> => {
    if (!supabase) {
      await new Promise((r) => setTimeout(r, 600));
      return "ok";
    }
    if (publicEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY && !captcha.current) return "captcha";
    rememberNext();
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        shouldCreateUser: signup,
        captchaToken: captcha.current || undefined,
        emailRedirectTo: `${publicEnv.NEXT_PUBLIC_SITE_URL}/auth/callback`,
      },
    });
    if (!error) return "ok";
    if (!error.status || error.status >= 500) return "offline";
    // Supabase's own wait between two emails ("...after 41 seconds"): show it as the resend countdown
    const wait = Number(/after (\d+) seconds?/i.exec(error.message)?.[1]);
    if (wait) return wait;
    if (error.status === 429 || error.code?.startsWith("over_")) return "limited";
    if (!signup && (error.code === "otp_disabled" || /signups not allowed/i.test(error.message))) return "ok";
    return "error";
  };

  const send = async () => {
    setBusy(true);
    setNotice(false);
    setSendErr(null);
    setCodeErr("");
    const r = await sendCode();
    captcha.current = ""; // tokens are single-use
    setCaptchaKey((k) => k + 1);
    setBusy(false);
    if (r === "limited") return setSendErr({ text: MSG_LIMIT });
    if (r === "captcha") return setSendErr({ text: "Still checking that you're human. Try again in a few seconds.", retry: send });
    if (r === "offline") return setSendErr({ text: MSG_OFFLINE, retry: send });
    if (r === "error") return setSendErr({ text: MSG_GENERIC, retry: send });
    const wait = typeof r === "number" ? r : RESEND_S;
    setSeconds(wait);
    if (typeof r !== "number") sessionStorage.setItem(PENDING, JSON.stringify({ email: email.trim(), at: Date.now() }));
    else setSendErr({ text: "We just sent you an email. Use that one, or wait to get another." });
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
    if (!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID) return setSendErr({ text: "Google sign-in isn't switched on yet. Use your email instead." });
    rememberNext();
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
          You picked {plan}. Your first video is still free, with 2 better versions of it.
        </p>
      )}

      <button
        type="button"
        onClick={() => void google()}
        className="mt-6 flex h-12 w-full items-center justify-center gap-2.5 rounded-xl border border-white/35 bg-surface text-[15px] font-bold text-white transition-transform duration-150 active:scale-[.97]"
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
          onBlur={() => email.trim() && validate()}
          inputMode="email"
          required
          aria-invalid={!!error}
          aria-describedby={`${mode}-email-err`}
          onAnimationEnd={() => setShake(false)}
          className={`mt-2 h-12 w-full rounded-xl border border-white/55 bg-surface px-4 text-[15px] text-white outline-none placeholder:text-muted focus:ring-2 focus:ring-white ${shake ? "auth-shake" : ""}`}
        />
        <p id={`${mode}-email-err`} aria-live="polite" className="mt-1.5 min-h-[20px] text-[13px] text-red-700">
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
          <div role="group" aria-label="6-digit code" className={`mt-6 flex gap-2 ${codeShake ? "auth-shake" : ""}`} onPaste={onPaste} onAnimationEnd={() => setCodeShake(false)}>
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
                aria-label={`Digit ${i + 1} of 6`}
                aria-describedby="code-msg"
                onChange={(e) => onDigit(i, e.target.value)}
                onKeyDown={(e) => onKey(i, e)}
                aria-invalid={!!codeErr}
                className="h-14 w-12 min-w-0 rounded-xl border border-white/55 bg-surface text-center font-display text-[24px] font-black text-white tabular-nums outline-none focus:ring-2 focus:ring-white"
              />
            ))}
          </div>
          <p id="code-msg" aria-live="polite" className={`mt-3 min-h-[20px] text-[13px] ${codeErr ? "text-red-700" : "text-muted"}`}>
            {checking ? "Checking..." : codeErr}
            {!checking && digits.every(Boolean) && codeErr && (
              <button type="button" onClick={() => void verify(digits.join(""))} className="ml-2 font-semibold text-white underline">
                Try again
              </button>
            )}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px]">
            <button
              type="button"
              disabled={seconds > 0 || busy}
              onClick={() => void send()}
              className="font-semibold tabular-nums text-white disabled:text-muted"
            >
              {busy ? "Sending..." : seconds > 0 ? `Resend in ${seconds}s` : "Resend code"}
            </button>
            <button type="button" onClick={backToEmail} className="text-muted underline">
              Use a different email
            </button>
          </div>
        </div>
      )}

      {notice && (
        <p role="status" className="mt-4 flex items-start gap-2.5 rounded-xl border border-line p-3 text-[14px] text-white">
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
        <p role="alert" className="mt-4 flex items-start gap-2.5 rounded-xl border border-line p-3 text-[14px] text-red-700">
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
            <Link href={other("/login")} className="text-white underline">
              Log in
            </Link>
          </>
        ) : (
          <>
            New here?{" "}
            <Link href={other("/signup")} className="text-white underline">
              Get your free video
            </Link>
          </>
        )}
      </p>
      {signup && (
        <p className="mt-2 text-[12px] text-muted">
          You must be 13 or older. By continuing you agree to our{" "}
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
