import "server-only";
import * as Sentry from "@sentry/nextjs";
import { anthropicClient, createBrain, readWish, type BrainConfig, type DirectorAction, type DirectorInput, type TalkInput, type Usage, type WishResult } from "@bloxreel/brain";
import { type Recipe, type Script } from "@bloxreel/shared";
import { isDemo } from "@/lib/env";
import { holdBudget } from "./budget";
import { canSpeak } from "./voice";
import { createAdminSupabase } from "@/lib/supabase/admin";

// Single integration point for jobs and the AI brain. Routes call only these functions.

export type EnqueueOpts = { delaySeconds?: number; idempotencyKey?: string };

/** Task ids are plain strings ("publish-post", "render-trial", ...) defined in packages/jobs. */
export async function enqueue(jobName: string, payload: Record<string, unknown>, opts: EnqueueOpts = {}): Promise<void> {
  const key = process.env.TRIGGER_SECRET_KEY;
  if (!key) {
    if (!isDemo) throw new Error("TRIGGER_SECRET_KEY is not set"); // a live job must never be dropped silently
    console.info("[enqueue demo]", jobName, Object.keys(payload).join(","));
    return;
  }
  // shortcut: REST call instead of @trigger.dev/sdk (not a web dependency); swap for tasks.trigger once the SDK is added to apps/web
  const res = await fetch(`https://api.trigger.dev/api/v1/tasks/${encodeURIComponent(jobName)}/trigger`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      payload,
      options: {
        ...(opts.delaySeconds ? { delay: `${opts.delaySeconds}s` } : {}),
        ...(opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
      },
    }),
  });
  if (!res.ok) throw new Error(`enqueue ${jobName} failed: ${res.status}`);
}

type Steps = {
  plan: { input: TalkInput; output: Recipe };
  director: { input: DirectorInput; output: { action: DirectorAction; plan: string } };
};

/** null when there is no API key or no AI budget left. Holds the dollars first and books the real cost. */
async function spending<T>(step: "plan" | "director" | "wish", userId: string, videoId: string | null, onNoBudget: (() => void) | undefined, run: (cfg: BrainConfig) => Promise<T>): Promise<T | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const db = createAdminSupabase();
  if (!apiKey || !db) return null;
  const hold = await holdBudget(db, step, userId, videoId);
  if (!hold) {
    onNoBudget?.();
    return null;
  }

  const writes: PromiseLike<void>[] = [];
  const onUsage = (u: Usage) => {
    // .then sends the query: a Supabase builder that nobody awaits never leaves the server.
    writes.push(db.from("ai_usage").insert({
      user_id: userId,
      video_id: videoId,
      provider: "anthropic",
      model: u.model,
      tokens_in: u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens,
      tokens_out: u.outputTokens,
      cost_usd: u.costUsd,
    }).then(({ error }) => { if (error) Sentry.captureMessage(`ai_usage insert failed: ${error.message}`); }));
  };
  try {
    return await run({ client: anthropicClient(apiKey), budget: { leftUsd: Number(hold.left_usd) }, onUsage });
  } finally {
    await Promise.all(writes);
    const { error } = await db.from("ai_usage").delete().eq("id", hold.hold_id); // after the real cost is in: never a moment with neither
    if (error) Sentry.captureMessage(`ai hold not released: ${error.message}`);
  }
}

/**
 * Null when there is no API key, no story, or no AI budget left; throws when the AI fails. Callers have a no-AI answer for both.
 * The caller checks and decrements the user's video quota first; this enforces the dollar caps and records the spend.
 */
export async function runBrain<K extends keyof Steps>(step: K, input: Steps[K]["input"], userId: string, videoId: string, onNoBudget?: () => void): Promise<Steps[K]["output"] | null> {
  return spending(step, userId, videoId, onNoBudget, async (cfg) => {
    const brain = createBrain(cfg);
    return step === "plan" ? await (canSpeak() ? brain.planTalk : brain.planStory)(input as TalkInput) as Steps[K]["output"] | null : await brain.nextDirectorAction(input as DirectorInput) as Steps[K]["output"];
  });
}

/** A stranger's text turned into edit wishes. null as above. The caller has already counted this try. */
export const runReadWish = (input: { wish: string; script?: Script }, userId: string, videoId: string | null): Promise<WishResult | null> =>
  spending("wish", userId, videoId, undefined, (cfg) => readWish(cfg, input));
