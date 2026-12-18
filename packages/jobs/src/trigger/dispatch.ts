import { schedules } from "@trigger.dev/sdk";
import { dueToDispatch } from "../logic/dispatch";
import { deps } from "./deps";
import { IDS } from "./ids";
import { publishPostTask } from "./publish-post";

export const dispatchTask = schedules.task({
  id: IDS.dispatch,
  cron: "*/5 * * * *",
  run: async () => {
    const due = await dueToDispatch(deps());
    if (due.length) {
      await publishPostTask.batchTrigger(
        due.map((p) => ({
          payload: { postId: p.postId },
          // Plain string keys are scoped to this run: they only stop a retried cron run from sending twice.
          // A post sent again by the next cron run (queue busy, kill switch) is settled by claimPost.
          options: { concurrencyKey: p.queueKey, idempotencyKey: `post:${p.postId}:${p.attempts}` },
        })),
      );
    }
    return { dispatched: due.length };
  },
});
