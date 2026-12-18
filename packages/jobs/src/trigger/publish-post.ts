import { task } from "@trigger.dev/sdk";
import { publishPost, publishRetriesExhausted } from "../logic/publish";
import { checkPostStatusTask } from "./check-post-status";
import { deps } from "./deps";
import { IDS } from "./ids";

// Triggered with concurrencyKey = social account, so one account posts one video at a time.
export const publishPostTask = task({
  id: IDS.publishPost,
  concurrency: { perKey: 1 },
  retry: { maxAttempts: 3, factor: 2, minTimeoutInMs: 30_000, maxTimeoutInMs: 10 * 60_000, randomize: true },
  maxDuration: 900,
  onFailure: async ({ payload, error }: { payload: { postId: string }; error: unknown }) => {
    await publishRetriesExhausted(deps(), payload.postId, error instanceof Error ? error.message : String(error));
  },
  run: async (payload: { postId: string }, { ctx }) => {
    const r = await publishPost(deps(), payload.postId, ctx.run.id);
    // TikTok / Instagram finish asynchronously: poll once a minute for up to 30 minutes.
    if (r.state === "processing") await checkPostStatusTask.trigger({ postId: payload.postId, check: 1 }, { delay: "1m" });
    return r;
  },
});
