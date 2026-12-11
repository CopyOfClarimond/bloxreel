import type { Metadata } from "next";
import { MOCK_SOCIALS, type Social, type SocialStatus } from "@/components/onboarding/mock";
import { isDemo } from "@/lib/env";
import { createServerSupabase } from "@/lib/supabase/server";
import SocialsClient from "./SocialsClient";

export const metadata: Metadata = { title: "Socials" };

const STATUS: Record<string, SocialStatus> = { active: "connected", needs_reconnect: "reconnect" };

async function load(): Promise<Social[]> {
  if (isDemo) return MOCK_SOCIALS;
  const { data } = (await (await createServerSupabase())?.from("social_accounts").select("platform, handle, status")) ?? { data: null };
  return MOCK_SOCIALS.map((m) => {
    const row = data?.find((r) => r.platform === m.platform);
    return { ...m, handle: row?.handle ?? null, status: STATUS[row?.status ?? ""] ?? "none" };
  });
}

export default async function SocialsPage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string }> }) {
  const [initial, q] = await Promise.all([load(), searchParams]);
  return <SocialsClient initial={initial} connected={q.connected} error={q.error} />;
}
