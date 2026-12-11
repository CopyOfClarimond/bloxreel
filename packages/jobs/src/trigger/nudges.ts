import { schedules } from "@trigger.dev/sdk";
import { activationNudges, deletionWarnings, winBacks } from "../logic/nudges";
import { deps } from "./deps";
import { IDS } from "./ids";

export const activationNudgesTask = schedules.task({ id: IDS.activationNudges, cron: "20 * * * *", run: async () => ({ sent: await activationNudges(deps()) }) });
export const retentionEmailsTask = schedules.task({
  id: IDS.retentionEmails,
  cron: "0 11 * * *",
  run: async () => ({ deletionWarnings: await deletionWarnings(deps()), winBacks: await winBacks(deps()) }),
});
