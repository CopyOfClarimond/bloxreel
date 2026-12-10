import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import SimpleHeader from "@/components/SimpleHeader";
import { DEMO_DEVICE_NAME } from "@/components/onboarding/mock";
import { isDemo } from "@/lib/env";
import { createServerSupabase } from "@/lib/supabase/server";
import LinkClient from "./LinkClient";

export const metadata: Metadata = { title: "Link this PC", robots: { index: false } };

const CODE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/i;

type Params = { searchParams: Promise<{ code?: string }> };

export default function LinkPage({ searchParams }: Params) {
  return (
    <>
      <SimpleHeader />
      <main className="flex min-h-[calc(100svh-68px)] items-center justify-center px-6 py-10">
        {/* reading the code is dynamic, so it streams inside Suspense (Next 16 cache components) */}
        <Suspense fallback={<div aria-hidden className="h-[420px] w-full max-w-[440px]" />}>
          <LinkBody searchParams={searchParams} />
        </Suspense>
      </main>
    </>
  );
}

async function LinkBody({ searchParams }: Params) {
  const raw = (await searchParams).code ?? "";
  const valid = CODE.test(raw);
  const code = raw.toUpperCase();

  if (valid && !isDemo) {
    const supabase = await createServerSupabase();
    const user = (await supabase?.auth.getUser())?.data.user;
    if (!user) redirect(`/login?next=${encodeURIComponent(`/link?code=${code}`)}`);
  }

  // Device name comes from device_codes in the desktop-link step.
  return <LinkClient code={valid ? code : null} deviceName={DEMO_DEVICE_NAME} />;
}
