import { schedules } from "@trigger.dev/sdk";
import { refreshTokens } from "../logic/refresh";
import { deps } from "./deps";
import { IDS } from "./ids";

export const refreshTokensTask = schedules.task({ id: IDS.refreshTokens, cron: "0 3 * * *", run: async () => refreshTokens(deps()) });
