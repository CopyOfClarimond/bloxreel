import type { PlanId } from "@bloxreel/shared";

export type BillingData = {
  plan: PlanId;
  renews: string;
  planUsed: number;
  planTotal: number;
  packVideos: number;
  postsPerDay: number;
};

/** Everything the client needs to open Paddle.js. Price ids and the client token are public by design. */
export type CheckoutCfg = {
  token: string;
  env: "sandbox" | "production";
  userId: string;
  email: string;
  prices: Record<PlanId, { monthly?: string; yearly?: string }> & { packs: Record<"pack10" | "pack30" | "pack90", string | undefined> };
};

// Demo data, used when Supabase is not configured.
export const MOCK_BILLING: BillingData = {
  plan: "pro",
  renews: "9 Jan",
  planUsed: 12,
  planTotal: 30,
  packVideos: 8,
  postsPerDay: 1,
};
