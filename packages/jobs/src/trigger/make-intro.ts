import { task } from "@trigger.dev/sdk";
import { introDeps } from "../deps.intro";
import { beginIntro, giveUp, makeIntro, type IntroPayload } from "../logic/intro";
import { deps } from "./deps";
import { IDS } from "./ids";

const intro = () => introDeps(deps());

export const makeIntroTask = task({
  id: IDS.makeIntro,
  concurrency: { total: 5 },
  // One try: a failed intro means the normal video.
  retry: { maxAttempts: 1 },
  maxDuration: 900,
  machine: "medium-1x",
  onFailure: async ({ payload, error }: { payload: IntroPayload; error: unknown }) => {
    await giveUp(intro(), payload, `intro job crashed: ${error instanceof Error ? error.message : String(error)}`);
  },
  run: async (payload: IntroPayload) => makeIntro(intro(), payload),
});

export const startIntro = (videoId: string) =>
  beginIntro(intro(), videoId, (p) => makeIntroTask.trigger(p, { idempotencyKey: `intro:title:${p.videoId}` }));
