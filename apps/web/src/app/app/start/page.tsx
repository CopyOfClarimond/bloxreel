import type { Metadata } from "next";
import { isDemo } from "@/lib/env";
import { createServerSupabase } from "@/lib/supabase/server";
import { DEMO_EMAIL } from "@/components/onboarding/mock";
import StartClient from "./StartClient";

export const metadata: Metadata = { title: "Head to your PC" };

export default async function StartPage() {
  let email = DEMO_EMAIL;
  if (!isDemo) {
    const supabase = await createServerSupabase();
    email = (await supabase?.auth.getUser())?.data.user?.email ?? "";
  }
  return <StartClient email={email} />;
}
