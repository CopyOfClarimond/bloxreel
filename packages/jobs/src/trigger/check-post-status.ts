import { task } from "@trigger.dev/sdk";
import { STATUS_MAX_CHECKS, checkPostStatus } from "../logic/status";
import { deps } from "./deps";
import { IDS } from "./ids";

export const checkPostStatusTask = task({
  id: IDS.checkPostStatus,
  retry: { maxAttempts: 3, factor: 2, minTimeoutInMs: 5_000, maxTimeoutInMs: 60_000, randomize: true },
  run: async (payload: { postId: string; check: number }) => {
    const r = await checkPostStatus(deps(), payload.postId, payload.check);
    if (r.state === "processing" && payload.check < STATUS_MAX_CHECKS) {
      await checkPostStatusTask.trigger({ postId: payload.postId, check: payload.check + 1 }, { delay: "1m" });
    }
    return r;
  },
});
