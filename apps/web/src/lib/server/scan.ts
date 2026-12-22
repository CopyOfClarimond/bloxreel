import "server-only";
import * as Sentry from "@sentry/nextjs";
import { anthropicClient, findHighlights, findStories, pickScripts, repairHighlight, seeShot, type BrainConfig, type PlanInput, type RepairInput, type ScanIndex, type ScanSource, type SeeInput, type Usage } from "@bloxreel/brain";
import { AI_CAPS_USD, LIMITS } from "@bloxreel/shared";
import { createAdminSupabase } from "@/lib/supabase/admin";

/** Most a step may cost. A normal scan is about $0.60 (estimate: 240,000 characters of code); all of it counts in the plan's monthly AI cap. */
const SCAN_HOLD_USD = { pick: 0.2, highlights: 0.9, plan: 0.9, repair: 0.25, see: 0.03 } as const;

type Run = {
  pick: { input: { index: ScanIndex }; output: { scripts: string[]; searches: string[] } };
  highlights: { input: { index: ScanIndex; sources: ScanSource[] }; output: Awaited<ReturnType<typeof findHighlights>> };
  plan: { input: PlanInput; output: Awaited<ReturnType<typeof findStories>> };
  see: { input: SeeInput; output: Awaited<ReturnType<typeof seeShot>> };
  repair: { input: RepairInput; output: Awaited<ReturnType<typeof repairHighlight>> };
};

/** Null without an API key or AI budget. The code of the game is never logged or stored: only usage numbers are. */
export async function runScan<K extends keyof Run>(step: K, input: Run[K]["input"], userId: string): Promise<Run[K]["output"] | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY, db = createAdminSupabase();
  if (!apiKey || !db) return null;
  const { data, error } = await db.rpc("ai_hold", {
    p_user: userId, p_video: null, p_hold: SCAN_HOLD_USD[step], p_video_cap: SCAN_HOLD_USD[step], p_caps: AI_CAPS_USD,
    p_day_cap: 2 * (Number(process.env.AI_DAILY_ALERT_USD) || LIMITS.aiDailyAlertUsd),
  });
  if (error) throw new Error(`ai_hold: ${error.message}`);
  const hold = data?.[0] as { hold_id: number; left_usd: number } | undefined;
  if (!hold) return null;
  const writes: PromiseLike<void>[] = [];
  const onUsage = (u: Usage) => {
    writes.push(db.from("ai_usage").insert({
      user_id: userId, video_id: null, provider: "anthropic", model: u.model,
      tokens_in: u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens, tokens_out: u.outputTokens, cost_usd: u.costUsd,
    }).then(({ error: e }) => { if (e) Sentry.captureMessage(`ai_usage insert failed: ${e.message}`); }));
  };
  const cfg: BrainConfig = { client: anthropicClient(apiKey), budget: { leftUsd: Number(hold.left_usd) }, onUsage };
  try {
    if (step === "pick") return await pickScripts(cfg, (input as Run["pick"]["input"]).index) as Run[K]["output"];
    if (step === "highlights") { const i = input as Run["highlights"]["input"]; return await findHighlights(cfg, i.index, i.sources) as Run[K]["output"]; }
    if (step === "plan") return await findStories(cfg, input as PlanInput) as Run[K]["output"];
    if (step === "see") return await seeShot(cfg, input as SeeInput) as Run[K]["output"];
    return await repairHighlight(cfg, input as RepairInput) as Run[K]["output"];
  } finally {
    await Promise.all(writes);
    const { error: e } = await db.from("ai_usage").delete().eq("id", hold.hold_id);
    if (e) Sentry.captureMessage(`ai hold not released: ${e.message}`);
  }
}
