import { schedules } from "@trigger.dev/sdk";
import { realLearnDeps } from "../deps.real";
import { studyGames } from "../logic/learn";
import { IDS } from "./ids";

// The database says which games are due (3 new videos with 72 h stats, or weekly), so most runs do nothing.
// One run at a time: two would pay for the same study (save_study still lets only one write).
export const studyGamesTask = schedules.task({ id: IDS.studyGames, cron: "40 */6 * * *", concurrency: { total: 1 }, maxDuration: 3600, run: async () => studyGames(realLearnDeps()) });
