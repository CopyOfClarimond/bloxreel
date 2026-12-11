import { schedules } from "@trigger.dev/sdk";
import { cleanupFailed, lifecycle } from "../logic/lifecycle";
import { deps } from "./deps";
import { IDS } from "./ids";

export const lifecycleTask = schedules.task({ id: IDS.lifecycle, cron: "30 4 * * *", maxDuration: 900, run: async () => lifecycle(deps()) });
export const cleanupStuckTask = schedules.task({ id: IDS.cleanupStuck, cron: "15 * * * *", run: async () => ({ refunded: await cleanupFailed(deps()) }) });
