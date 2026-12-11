import { schedules } from "@trigger.dev/sdk";
import { spendWatch } from "../logic/spend";
import { deps } from "./deps";
import { IDS } from "./ids";

export const spendWatchTask = schedules.task({ id: IDS.spendWatch, cron: "5 * * * *", run: async () => spendWatch(deps()) });
