import { schedules } from "@trigger.dev/sdk";
import { pullStats } from "../logic/stats";
import { deps } from "./deps";
import { IDS } from "./ids";

export const collectStatsTask = schedules.task({ id: IDS.collectStats, cron: "7 * * * *", maxDuration: 900, run: async () => pullStats(deps()) });
