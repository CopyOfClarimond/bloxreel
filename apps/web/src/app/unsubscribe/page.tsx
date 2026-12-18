import type { Metadata } from "next";
import { Suspense } from "react";
import SimpleHeader from "@/components/SimpleHeader";
import { UUID_RE } from "@/lib/server/uploads";

// no-referrer: the link's token must not travel on to the next page.
export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false }, referrer: "no-referrer" };

type Params = { searchParams: Promise<{ token?: string; done?: string; error?: string }> };

export default function UnsubscribePage({ searchParams }: Params) {
  return (
    <>
      <SimpleHeader />
      <main id="main" tabIndex={-1} className="mx-auto max-w-[560px] px-6 py-16 outline-none">
        <Suspense fallback={<div className="min-h-[200px]" />}>
          <Body searchParams={searchParams} />
        </Suspense>
      </main>
    </>
  );
}

async function Body({ searchParams }: Params) {
  const q = await searchParams;
  const token = typeof q.token === "string" && UUID_RE.test(q.token) ? q.token : null;
  const [title, text] = q.done
    ? ["You're unsubscribed", "We won't send you tips, weekly reports, reminders to make videos or offers anymore."]
    : token
      ? ["Stop these emails?", "No more tips, weekly reports, reminders to make videos or offers."]
      : ["That didn't work", "Open the unsubscribe link in the email again. If it still fails, reply to the email and we'll do it for you."];
  return (
    <>
      <h1 className="font-display text-[32px] font-black leading-tight text-white">{title}</h1>
      <p className="mt-3 text-[16px] text-muted">{text}</p>
      {(q.done || token) && <p className="mt-2 text-[14px] text-muted">You still get emails about payments, sign-ins, your account and posts that need you.</p>}
      {token && !q.done && (
        <form method="post" action={`/api/unsubscribe?token=${token}`} className="mt-6">
          <button type="submit" className="btn btn-block">Unsubscribe</button>
        </form>
      )}
    </>
  );
}
