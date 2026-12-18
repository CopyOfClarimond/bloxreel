import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import SimpleHeader from "@/components/SimpleHeader";
import { DEMO_DEVICE_NAME } from "@/components/onboarding/mock";
import { isDemo } from "@/lib/env";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import LinkClient from "./LinkClient";

export const metadata: Metadata = { title: "Link this PC", robots: { index: false } };

const CODE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/i;

type Params = { searchParams: Promise<{ code?: string }> };

export default function LinkPage({ searchParams }: Params) {
  return (
    <>
      <SimpleHeader />
      <main id="main" tabIndex={-1} className="flex min-h-[calc(100svh-68px)] items-center justify-center px-6 py-10">
        {/* reading the code is dynamic, so it streams inside Suspense (Next 16 cache components) */}
        <Suspense fallback={<div aria-hidden className="h-[420px] w-full max-w-[440px]" />}>
          <LinkBody searchParams={searchParams} />
        </Suspense>
      </main>
    </>
  );
}

async function LinkBody({ searchParams }: Params) {
  await connection(); // session checks read the clock, which a prerender may not
  const raw = (await searchParams).code ?? "";
  const valid = CODE.test(raw);
  const code = raw.toUpperCase();

  let deviceName: string | null = DEMO_DEVICE_NAME;
  if (valid && !isDemo) {
    const supabase = await createServerSupabase();
    const user = (await supabase?.auth.getUser())?.data.user;
    if (!user) redirect(`/login?next=${encodeURIComponent(`/link?code=${code}`)}`);
    // The PC's own name, so nobody approves a computer they don't recognise. No row = used, denied or expired.
    const { data, error } = (await createAdminSupabase()
      ?.from("device_codes").select("device_name").eq("user_code", code)
      .is("user_id", null).is("denied_at", null).gt("expires_at", new Date().toISOString()).maybeSingle()) ?? { data: null, error: null };
    if (error) throw new Error("device code lookup failed"); // an outage is not a bad code
    deviceName = data?.device_name ?? null;
  }

  return <LinkClient code={valid && deviceName ? code : null} deviceName={deviceName ?? ""} />;
}
