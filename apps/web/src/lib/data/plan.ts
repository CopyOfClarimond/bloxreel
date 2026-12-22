import { isGameLocked, maxGames, PLAN_IDS, PLANS, type PlanId } from "@bloxreel/shared";
import type { Account, Game, Social } from "./types";

/** The accounts this game posts to. */
export const gameSocials = (a: Pick<Account, "socials">, g: Pick<Game, "settings">): Social[] => a.socials.filter((s) => s.set === g.settings.socialSet);

/** TikTok needs a saved privacy choice: without it approve_videos refuses every video and autopilot never posts. */
export const autopilotBlocked = (g: Pick<Game, "settings" | "platforms">, socials: Social[]): boolean =>
  !g.settings.tiktok?.privacy && g.platforms.includes("tiktok") && gameSocials({ socials }, g).some((s) => s.platform === "tiktok" && s.connected);

/** Someone with a plan switches it on the billing page; a second checkout would start a second subscription. */
export const upgradeHref = (plan: PlanId | null) => (plan ? "/app/billing#plan" : "/app/upgrade");

export const locked = (d: { account: Pick<Account, "plan">; games: Game[] }, gameId: string) => isGameLocked(d.account.plan, d.games, gameId);

export const gamesText = (n: number) => (n === Infinity ? "Unlimited games" : n === 1 ? "1 game" : `Up to ${n} games`);

/** Why no more games fit, or null. */
export function gameLimitText(plan: PlanId | null, count: number): string | null {
  const max = maxGames(plan);
  if (count < max) return null;
  const next = PLAN_IDS.find((id) => PLANS[id].maxGames > max);
  return `${plan ? `${PLANS[plan].label} has` : "Without a plan you have"} room for ${max === 1 ? "1 game" : `${max} games`}.${next ? ` ${PLANS[next].label} has room for ${PLANS[next].maxGames}.` : ""}`;
}
