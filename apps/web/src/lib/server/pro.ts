import "server-only";
import * as Sentry from "@sentry/nextjs";
import { PLANS, type PlanId } from "@bloxreel/shared";
import { serverEnv } from "@/lib/env";

export const PRO_REFUSED = "Pro and Studio can't be bought right now. Starter is available.";

/** True when this plan may not be sold now. */
export const planBlocked = (plan: PlanId): boolean => PLANS[plan].aiVideosPerMonth > 0 && proBlocked();

/** Live payments without the Higgsfield keys would sell AI intros nobody can make. Keys must be set on Vercel and Trigger.dev. */
export function proBlocked(): boolean {
  const e = serverEnv();
  if (e.PADDLE_ENV !== "production" || (e.HIGGSFIELD_KEY && e.HIGGSFIELD_SECRET)) return false;
  const msg = "PRO AND STUDIO ARE NOT FOR SALE: Paddle is live but HIGGSFIELD_KEY / HIGGSFIELD_SECRET are missing";
  console.error(msg);
  Sentry.captureMessage(msg, "fatal");
  return true;
}
