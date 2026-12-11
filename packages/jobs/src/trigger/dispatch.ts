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
          // attempts in the key: a post re-queued after reconnect is not deduped against its old run.
          options: { concurrencyKey: p.socialAccountId, idempotencyKey: `post:${p.postId}:${p.attempts}` },
        })),
      );
    }
    return { dispatched: due.length };
  },
});
