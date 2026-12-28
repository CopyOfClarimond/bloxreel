import { isGameLocked, maxGames, PLAN_IDS, PLANS, type PlanId } from "@bloxreel/shared";
import type { Account, Game, Social } from "./types";

/** Who each plan is for, and what it adds to the one before. Pricing, upgrade and billing all show these. */
export const PLAN_PITCH: Record<PlanId, string> = {
  cheap: "Your game shows up every day while you build.",
  pro: "It learns what works for your game and tries new ideas every week.",
  studio: "You direct it: your ideas, all your games, two sets of channels.",
};
const { cheap, pro, studio } = PLANS;
export const PLAN_NEW: Record<PlanId, string[]> = {
  cheap: [
    `${cheap.videosPerMonth} videos a month: one a day`,
    "Posted for you to TikTok, YouTube Shorts and Reels, on autopilot if you want",
    `${cheap.postsPerDay} post a day per game`,
    `${cheap.revisions} change per video: say what, we remake it`,
    "Stats of every post",
    "No watermark",
    `Up to ${cheap.maxGames} games share the videos`,
    "Intro template and extra video packs",
  ],
  pro: [
    "Everything in Starter, plus",
    `${pro.videosPerMonth} videos a month: two a day`,
    "Learns from your stats: what works, why viewers left, and the next videos planned from it",
    "Fresh video ideas researched every week",
    `${pro.revisions} changes per video`,
    `Up to ${pro.postsPerDay} posts a day per game`,
    `Up to ${pro.maxGames} games`,
  ],
  studio: [
    "Everything in Pro, plus",
    `${studio.videosPerMonth} videos a month: up to 3 a day for each game`,
    "Tell it what to make: your own idea per game",
    `${studio.revisions} changes per video`,
    `Up to ${studio.postsPerDay} posts a day per game`,
    "Unlimited games",
    `${studio.socialSets} sets of channels (${studio.socialSets * 3} channels). Each game picks its set`,
  ],
};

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
