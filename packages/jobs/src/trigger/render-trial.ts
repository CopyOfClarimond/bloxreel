import { task } from "@trigger.dev/sdk";
import { failVideo } from "../logic/common";
import { renderTrial } from "../logic/render-trial";
import { deps } from "./deps";
import { IDS } from "./ids";
import { startIntro } from "./make-intro";

export const renderTrialTask = task({
  id: IDS.renderTrial,
  concurrency: { total: 3 },
  retry: { maxAttempts: 2, factor: 2, minTimeoutInMs: 10_000, maxTimeoutInMs: 60_000 },
  maxDuration: 900,
  // A 20-line talk peaks at 3.3 GB on the server's ffmpeg 5.1 (measured 2026-12-28), and fewer threads do not change that.
  machine: "large-1x",
  onFailure: async ({ payload, error }) => {
    await failVideo(deps(), payload.videoId, `render crashed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300));
  },
  run: async (payload: { videoId: string }) => renderTrial(deps(), payload.videoId, startIntro),
});
