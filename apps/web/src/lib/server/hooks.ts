import "server-only";
import { createBrain, DEFAULT_MODEL, type BrainClient } from "@bloxreel/brain";
import { createAdminSupabase } from "@/lib/supabase/admin";

// Single integration point for jobs and the AI brain. Routes call only these two functions.

export type EnqueueOpts = { delaySeconds?: number; idempotencyKey?: string };

/** Task ids are plain strings ("publish-post", "render-trial", ...) defined in packages/jobs. */
export async function enqueue(jobName: string, payload: Record<string, unknown>, opts: EnqueueOpts = {}): Promise<void> {
  const key = process.env.TRIGGER_SECRET_KEY;
  if (!key) {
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

export type BrainStep = "plan" | "score" | "captions" | "director";

// Minimal fetch client with the shape @bloxreel/brain expects from the Anthropic SDK.
function anthropicClient(apiKey: string): BrainClient {
  return {
    messages: {
      async create(params: unknown) {
        const res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
          body: JSON.stringify(params),
        });
        if (!res.ok) throw Object.assign(new Error(`anthropic ${res.status}`), { status: res.status });
        return res.json();
      },
    },
  };
}

const DEMO: Record<BrainStep, unknown> = {
  plan: { hook: "Wait for the end", moments: [], captions: true },
  score: { scores: [] },
  captions: { title: "Demo title", caption: "Demo caption", hashtags: ["roblox", "gaming"] },
  director: { commands: [] },
};

/** The caller checks and decrements the user's quota first; this only records the spend. */
export async function runBrain(step: BrainStep, input: unknown, userId: string, opts: { videoId?: string } = {}): Promise<unknown> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return DEMO[step];
  const db = createAdminSupabase();
  const brain = createBrain({
    client: anthropicClient(apiKey),
    onUsage: (u) => {
      void db?.from("ai_usage").insert({
        user_id: userId,
        video_id: opts.videoId ?? null, // per-video $ cap reads this
        provider: "anthropic",
        model: DEFAULT_MODEL,
        tokens_in: u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens,
        tokens_out: u.outputTokens,
        cost_usd: u.costUsd,
      });
    },
  });
  // The shape of `input` is the caller's contract with the matching brain method.
  const i = input as never;
  switch (step) {
    case "plan": return brain.planBatch(i);
    case "score": return brain.scoreMoments(i);
    case "captions": return brain.writeCaptions(i);
    case "director": return brain.nextDirectorAction(i);
  }
}
