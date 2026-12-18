import { Suspense } from "react";
import { ListSkeleton } from "@/components/dash/ui";
import BillingView from "@/components/billing/BillingView";
import { getBilling } from "@/components/billing/server";

export const metadata = { title: "Billing" };

// Per-user data streams inside Suspense (Next 16 cache components)
export default function Page() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-3xl px-4 py-8"><ListSkeleton rows={3} /></div>}>
      <Body />
    </Suspense>
  );
}

async function Body() {
  const b = await getBilling();
  return <BillingView data={b?.data} checkout={b?.checkout ?? null} />;
}
