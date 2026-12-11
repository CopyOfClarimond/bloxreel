import UpgradeView from "@/components/billing/UpgradeView";
import { getCheckoutCfg } from "@/components/billing/server";

export const metadata = { title: "Start posting daily" };

export default async function Page() {
  // proof: pass real results here once they exist (no fake reviews).
  return <UpgradeView checkout={await getCheckoutCfg()} />;
}
