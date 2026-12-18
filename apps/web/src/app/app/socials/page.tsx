import { socialSets } from "@bloxreel/shared";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/dash/ui";
import { MOCK_SOCIALS, type Social, type SocialStatus } from "@/components/onboarding/mock";
import { isDemo } from "@/lib/env";
import { mayConnect, zernio } from "@/lib/server/oauth";
import { currentPlan } from "@/lib/server/plan";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import SocialsClient from "./SocialsClient";

export const metadata: Metadata = { title: "Socials" };

const STATUS: Record<string, SocialStatus> = { active: "connected", needs_reconnect: "reconnect" };

async function load(): Promise<Social[]> {
  if (isDemo) return MOCK_SOCIALS;
  await connection(); // session checks read the clock, which a prerender may not
  const { data, error } = (await (await createServerSupabase())?.from("social_accounts").select("id, platform, handle, status, set_no")) ?? { data: null, error: null };
  if (error) throw new Error("social accounts read failed"); // the error page beats showing everything as disconnected
  return ([1, 2] as const).flatMap((set) => MOCK_SOCIALS.map((m) => {
    const rows = data?.filter((r) => r.platform === m.platform && r.set_no === set) ?? [];
    const row = rows.find((r) => r.status === "active") ?? rows[0];
    return { ...m, set, id: row?.id, handle: row?.handle ?? null, status: STATUS[row?.status ?? ""] ?? "none" };
  }));
}

/** Only a hint for the page; the connect route decides. sets = how many the plan has. */
async function loadAllowed(): Promise<{ unlocked: boolean; sets: number }> {
  const db = isDemo ? null : createAdminSupabase();
  if (!db) return { unlocked: true, sets: 1 };
  await connection();
  const user = (await (await createServerSupabase())?.auth.getUser())?.data.user;
  if (!user) return { unlocked: true, sets: 1 };
  const [unlocked, plan] = await Promise.all([mayConnect(db, user.id), currentPlan(db, user.id)]);
  return { unlocked, sets: socialSets(plan) };
}

type Params = { searchParams: Promise<{ connected?: string; set?: string; error?: string }> };

// Reading the query is dynamic, so it streams inside Suspense (Next 16 cache components)
export default function SocialsPage({ searchParams }: Params) {
  return (
    <Suspense fallback={<div className="mx-auto w-full max-w-[720px] px-4 py-10"><ListSkeleton rows={3} /></div>}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ searchParams }: Params) {
  const [initial, allowed, q] = await Promise.all([load(), loadAllowed(), searchParams]);
  return <SocialsClient initial={initial} connected={q.connected} connectedSet={q.set === "2" ? 2 : 1} error={q.error} available={isDemo || !!zernio()} {...allowed} />;
}
