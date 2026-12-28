import { LIMITS } from "@bloxreel/shared";
import { task } from "@trigger.dev/sdk";
import { failVideo } from "../logic/common";
import { validateVideo } from "../logic/validate";
import { deps } from "./deps";
import { IDS } from "./ids";
import { startIntro } from "./make-intro";

export const validateUploadTask = task({
  id: IDS.validateUpload,
  concurrency: { total: 5 },
  retry: { maxAttempts: 2, factor: 2, minTimeoutInMs: 10_000, maxTimeoutInMs: 60_000 },
  maxDuration: 600,
  // Retries spent: never leave a paid video stuck, give the credit back.
  onFailure: async ({ payload, error }) => {
    await failVideo(deps(), payload.videoId, `validation crashed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300), LIMITS.refundsAfterRecipePerDay);
  },
  run: async (payload: { videoId: string }) => validateVideo(deps(), payload.videoId, startIntro),
});
