import BillingView from "@/components/billing/BillingView";
import { getBilling } from "@/components/billing/server";

export const metadata = { title: "Billing" };

export default async function Page() {
  const b = await getBilling();
  return <BillingView data={b?.data} checkout={b?.checkout ?? null} />;
}
