import CancelFlow from "@/components/billing/CancelFlow";
import { getBilling } from "@/components/billing/server";

export const metadata = { title: "Cancel plan" };

export default async function Page() {
  const b = await getBilling();
  return <CancelFlow data={b?.data} />;
}
