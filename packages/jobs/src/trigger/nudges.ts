import { schedules } from "@trigger.dev/sdk";
import { deletionWarnings, winBacks } from "../logic/nudges";
import { deps } from "./deps";
import { IDS } from "./ids";

export const retentionEmailsTask = schedules.task({
  id: IDS.retentionEmails,
  cron: "0 11 * * *",
  run: async () => ({ deletionWarnings: await deletionWarnings(deps()), winBacks: await winBacks(deps()) }),
});
