import type { Idea } from "@bloxreel/shared";
import type { KillSwitch, Logger } from "../deps";
import { DAY, dayKey } from "./common";

export interface IdeasDeps {
  db: {
    getKillSwitch(): Promise<KillSwitch>;
    claimOnce(key: string): Promise<boolean>;
    saveIdeas(week: string, ideas: Idea[]): Promise<void>;
  };
  /** null without an AI key. */
  find: ((today: string) => Promise<Idea[]>) | null;
  logger: Logger;
  now(): number;
}

/** Once per week (from its Monday). A search that fails is not paid for twice: that week keeps last week's ideas. */
export async function weeklyIdeas(x: IdeasDeps): Promise<number> {
  if (!x.find) {
    x.logger.info("ideas: no AI key, skipped");
    return 0;
  }
  if (["batches", "all"].includes(await x.db.getKillSwitch())) return 0;
  const now = x.now();
  const week = dayKey(now - ((new Date(now).getUTCDay() + 6) % 7) * DAY);
  if (!(await x.db.claimOnce(`ideas:${week}`))) return 0;
  const ideas = await x.find(dayKey(now));
  if (ideas.length) await x.db.saveIdeas(week, ideas);
  return ideas.length;
}
