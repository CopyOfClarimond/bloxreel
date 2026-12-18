import type { Metadata } from "next";
import { connection } from "next/server";
import { isDemo } from "@/lib/env";
import { createServerSupabase } from "@/lib/supabase/server";
import { DEMO_EMAIL } from "@/components/onboarding/mock";
import StartClient from "./StartClient";

export const metadata: Metadata = { title: "Head to your PC" };

export default async function StartPage() {
  let email = DEMO_EMAIL;
  if (!isDemo) {
    await connection(); // session checks read the clock, which a prerender may not
    const supabase = await createServerSupabase();
    email = (await supabase?.auth.getUser())?.data.user?.email ?? "";
  }
  return <StartClient email={email} />;
}
