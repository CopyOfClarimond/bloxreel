import "server-only";
import * as Sentry from "@sentry/nextjs";
import { AI_CAPS_USD, LIMITS } from "@bloxreel/shared";
import type { createAdminSupabase } from "@/lib/supabase/admin";

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;
// Booked before each call, so calls sent at the same time cannot all spend the same dollars.
const HOLD_USD = { plan: 0.15, director: 0.02, voice: 0.08, wish: 0.01, /** all of a new version, booked while it is asked for */ version: 0.25 };

export async function holdBudget(db: Db, step: keyof typeof HOLD_USD, userId: string, videoId: string | null): Promise<{ hold_id: number; left_usd: number } | null> {
  const { data, error } = await db.rpc("ai_hold", {
    p_user: userId, p_video: videoId, p_hold: HOLD_USD[step], p_video_cap: LIMITS.agentMaxUsdPerVideo, p_caps: AI_CAPS_USD,
    p_day_cap: 2 * (Number(process.env.AI_DAILY_ALERT_USD) || LIMITS.aiDailyAlertUsd),
  });
  if (error) throw new Error(`ai_hold: ${error.message}`); // no AI without a budget check; callers have a no-AI answer
  return data?.[0] ?? null;
}

export async function releaseBudget(db: Db, holdId: number): Promise<void> {
  const { error } = await db.from("ai_usage").delete().eq("id", holdId);
  if (error) Sentry.captureMessage(`ai hold not released: ${error.message}`); // it expires after 15 minutes
}
