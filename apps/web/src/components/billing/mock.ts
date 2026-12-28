import type { PlanId } from "@bloxreel/shared";

export type BillingData = {
  /** null = no running plan (never subscribed, or it ended). Pack videos can still be left. */
  plan: PlanId | null;
  yearly: boolean;
  state: "active" | "past_due" | "pausing" | "paused" | "ending";
  /** Day the plan renews. "ending": it ends. "pausing": the pause starts. "paused": it starts, and charges, again. */
  renews: string;
  /** "pausing": the day it starts, and charges, again. */
  resumes: string | null;
  /** The same day if it is paused now for 1, 2 or 3 months. */
  resumeIn: [string, string, string];
  planUsed: number;
  /** what arrived this month; after a switch in the middle of it, not the plan's full number */
  planTotal: number;
  packVideos: number;
  postsPerDay: number;
  /** yearly and more than a month left: no smaller plan yet */
  noDown: boolean;
  /** 18+ already confirmed */
  adult: boolean;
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
  plan: "cheap",
  yearly: false,
  state: "active",
  renews: "9 Jan",
  resumes: null,
  resumeIn: ["9 Feb", "9 Mar", "9 Apr"],
  planUsed: 12,
  planTotal: 30,
  packVideos: 0,
  postsPerDay: 3,
  noDown: false,
  adult: true,
};
