"use client";

import { useState } from "react";
import ObStyles, { btn, btnDanger, card } from "@/components/onboarding/Styles";
import { clearDashCache } from "@/lib/data/cache";
import { useDashboard } from "@/lib/data/store";
import { isDemo } from "@/lib/env";
import { createBrowserSupabase } from "@/lib/supabase/client";

const leave = (to: string) => {
  clearDashCache(); // the next person on this browser must not see this account
  location.assign(to);
};

export default function AccountClient() {
  const d = useDashboard();
  const [busy, setBusy] = useState<"" | "out" | "delete">("");
  const [asking, setAsking] = useState(false);
  const [word, setWord] = useState("");
  const [err, setErr] = useState("");

  const signOut = async () => {
    setBusy("out");
    setErr("");
    const r = await createBrowserSupabase()?.auth.signOut({ scope: "local" }).catch(() => ({ error: true }));
    if (!r?.error) return leave(isDemo ? "/" : "/login");
    setBusy("");
    setErr("Couldn't sign out. Check your connection and try again.");
  };

  const remove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (word !== "DELETE" || busy) return;
    setBusy("delete");
    setErr("");
    const r = await fetch("/api/account/delete", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: "DELETE" }),
    }).catch(() => null);
    if (r?.ok) return leave(isDemo ? "/" : "/login?error=deleted");
    setBusy("");
    setErr("Couldn't delete the account. Nothing was removed. Try again.");
  };

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-10">
      <ObStyles />
      <h2 className="font-display text-[28px] font-black">Account</h2>
      <section className={`${card} mt-8 flex flex-wrap items-center justify-between gap-3 p-5`}>
        <p className="min-w-0 text-[15px] text-muted">
          Signed in as <span className="block break-all font-semibold text-text">{d.account.email || "…"}</span>
        </p>
        <button type="button" className={btn} disabled={!!busy} onClick={() => void signOut()}>
          {busy === "out" ? "Signing out…" : "Sign out"}
        </button>
      </section>
      <section className={`${card} mt-4 p-5`} aria-labelledby="del">
        <h3 id="del" className="text-[16px] font-semibold">Delete my account</h3>
        <p className="mt-1 text-[14px] text-muted">
          This cancels your plan now, with no more charges. It disconnects your socials and PCs, and scheduled posts stop. Your videos and data are erased after 30 days.
        </p>
        {asking ? (
          <form onSubmit={(e) => void remove(e)} className="mt-4 flex flex-wrap items-end gap-2">
            <label className="text-[14px] font-semibold">
              Type DELETE to confirm
              <input className="field mt-1.5 block w-full" value={word} onChange={(e) => setWord(e.target.value)} autoFocus autoComplete="off" autoCapitalize="characters" />
            </label>
            <button type="submit" className={btnDanger} disabled={word !== "DELETE" || !!busy}>
              {busy === "delete" ? "Deleting…" : "Delete my account"}
            </button>
            <button type="button" className={btn} disabled={!!busy} onClick={() => { setAsking(false); setWord(""); }}>
              Keep it
            </button>
          </form>
        ) : (
          <button type="button" className={`${btnDanger} mt-4`} onClick={() => setAsking(true)}>
            Delete my account
          </button>
        )}
      </section>
      {err && <p role="alert" className="mt-4 text-[14px] text-red-300">{err}</p>}
    </div>
  );
}
