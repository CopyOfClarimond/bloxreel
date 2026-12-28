import { schedules } from "@trigger.dev/sdk";
import { realIdeasDeps, realLearnDeps } from "../deps.real";
import { weeklyIdeas } from "../logic/ideas";
import { studyGames } from "../logic/learn";
import { IDS } from "./ids";

// The database says which games are due (3 new videos with 72 h stats, or weekly), so most runs do nothing.
// One run at a time: two would pay for the same study (save_study still lets only one write).
export const studyGamesTask = schedules.task({ id: IDS.studyGames, cron: "40 */6 * * *", concurrency: { total: 1 }, maxDuration: 3600, run: async () => {
  // The weekly idea search rides along here: the free Trigger plan has no schedule left. It never stops the study.
  const ideas = realIdeasDeps();
  await weeklyIdeas(ideas).catch((e: unknown) => ideas.logger.error("ideas failed", { error: e instanceof Error ? e.message : String(e) }));
  return studyGames(realLearnDeps());
} });
