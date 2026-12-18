import { Suspense } from "react";
import { ListSkeleton } from "@/components/dash/ui";
import UpgradeView from "@/components/billing/UpgradeView";
import { redirect } from "next/navigation";
import { getCheckoutCfg, hasPlan } from "@/components/billing/server";

export const metadata = { title: "Start posting daily" };

// Per-user data streams inside Suspense (Next 16 cache components)
type Params = { searchParams: Promise<{ plan?: string; billing?: string }> };

export default function Page({ searchParams }: Params) {
  return (
    <Suspense fallback={<div className="mx-auto max-w-3xl px-4 py-8"><ListSkeleton rows={3} /></div>}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}

async function Body({ searchParams }: Params) {
  // proof: pass real results here once they exist (no fake reviews).
  if (await hasPlan()) redirect("/app/billing"); // a second checkout would start a second subscription
  const [checkout, q] = await Promise.all([getCheckoutCfg(), searchParams]);
  return <UpgradeView checkout={checkout} initialPlan={q.plan === "pro" || q.plan === "studio" ? q.plan : "cheap"} initialYearly={q.billing === "yearly"} />;
}
