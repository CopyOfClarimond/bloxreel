import { task } from "@trigger.dev/sdk";
import { advanceReady } from "../logic/approve";
import { deps } from "./deps";
import { IDS } from "./ids";

// Triggered by the Paddle webhook after a payment: the free video's clean file becomes approvable.
export const unlockTrialTask = task({
  id: IDS.unlockTrial,
  retry: { maxAttempts: 3, factor: 2, minTimeoutInMs: 5_000, maxTimeoutInMs: 60_000, randomize: true },
  run: async (payload: { userId: string }) => ({ unlocked: await advanceReady(deps(), payload.userId) }),
});
