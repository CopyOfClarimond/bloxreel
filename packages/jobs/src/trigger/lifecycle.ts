import { schedules } from "@trigger.dev/sdk";
import { advanceReady } from "../logic/approve";
import { cleanupFailed, lifecycle } from "../logic/lifecycle";
import { recoverPosts } from "../logic/publish";
import { tidySocials } from "../logic/socials";
import { deps } from "./deps";
import { IDS } from "./ids";

export const lifecycleTask = schedules.task({ id: IDS.lifecycle, cron: "30 4 * * *", maxDuration: 900, run: async () => {
  const [files, socials] = await Promise.allSettled([lifecycle(deps()), tidySocials(deps())]);
  for (const r of [files, socials]) if (r.status === "rejected") throw r.reason;
  return { files, socials };
} });
export const cleanupStuckTask = schedules.task({
  id: IDS.cleanupStuck,
  cron: "15 * * * *",
  maxDuration: 900,
  run: async () => {
    const d = deps();
    // All four run even if one fails; the failure still shows up as a failed run.
    const r = await Promise.allSettled([cleanupFailed(d), advanceReady(d), recoverPosts(d), d.db.grantYearlyCredits()]);
    const bad = r.find((x) => x.status === "rejected");
    if (bad) throw bad.reason;
    const [closed, advanced, recovered, granted] = r.map((x) => (x.status === "fulfilled" ? x.value : 0));
    return { closed, advanced, recovered, granted };
  },
});
