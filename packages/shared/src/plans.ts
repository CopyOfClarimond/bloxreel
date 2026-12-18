/** The owner's price table of 2026-12-12. `cheap` is the id of Starter in the database and at Paddle. */
export const PLANS = {
  cheap: { label: "Starter", priceMonthlyUsd: 29, priceYearlyUsd: 290, videosPerMonth: 30, aiVideosPerMonth: 0, maxGames: 2, socialSets: 1, aiCapUsd: 3 },
  pro: { label: "Pro", priceMonthlyUsd: 49, priceYearlyUsd: 490, videosPerMonth: 60, aiVideosPerMonth: 3, maxGames: 3, socialSets: 1, aiCapUsd: 8 },
  studio: { label: "Studio", priceMonthlyUsd: 99, priceYearlyUsd: 990, videosPerMonth: 120, aiVideosPerMonth: 6, maxGames: Infinity, socialSets: 2, aiCapUsd: 16 },
} as const;

export type PlanId = keyof typeof PLANS;
export const PLAN_IDS = ["cheap", "pro", "studio"] as const satisfies readonly PlanId[];
export const isPlanId = (x: unknown): x is PlanId => PLAN_IDS.includes(x as PlanId);

/** Without a plan: videos per account in total, watermarked, to watch and download. claim_trial() in the database grants the same number. */
export const FREE = { videos: 3, maxGames: 1 } as const;

export const maxGames = (plan: PlanId | null): number => (plan ? PLANS[plan].maxGames : FREE.maxGames);
/** The games that may film: the oldest ones, as many as the plan has. The others stay visible. `games` is in the order they were added. */
export const isGameLocked = (plan: PlanId | null, games: { id: string }[], id: string): boolean => games.findIndex((g) => g.id === id) >= maxGames(plan);
/** One set = one TikTok, one YouTube and one Instagram account. */
export type SocialSet = 1 | 2;
export const socialSets = (plan: PlanId | null): number => (plan ? PLANS[plan].socialSets : 1);

export const PACKS = [
  { id: "pack10", videos: 10, priceUsd: 9 },
  { id: "pack30", videos: 30, priceUsd: 24 },
  { id: "pack90", videos: 90, priceUsd: 65 },
] as const;

export const LIMITS = {
  maxBatchSize: 14,
  maxRunningBatches: 1,
  maxVideoBytes: 200 * 1024 * 1024,
  maxPreviewBytes: 30 * 1024 * 1024,
  uploadPartBytes: 10 * 1024 * 1024,
  maxUploadParts: 20,
  storageQuotaBytes: 5 * 1024 ** 3,
  maxUploadStrikes: 3,
  /** The recipe is enough to render the video at home, so refunds after it are limited. */
  refundsAfterRecipePerDay: 5,
  videoSeconds: { min: 12, max: 60 },
  trialPreviewDeleteDays: 7,
  rawRetentionDays: 30,
  staleReservationHours: 3,
  agentMaxStepsPerVideo: 60,
  /** About three times the average video, so one difficult video cannot eat a month. */
  agentMaxUsdPerVideo: 0.25,
  /** Unlimited games still need an end for a script that adds them in a loop. */
  maxGamesPerAccount: 500,
  /** Used when AI_DAILY_ALERT_USD is not set. All AI stops for the day at twice the alert. */
  aiDailyAlertUsd: 50,
  toolResultMaxBytes: 50_000,
} as const;

/** AI spend per user and month in USD; past it videos get the stories written without AI. `free` = never had a paid video, `none` = paid before, no plan now. */
export const AI_CAPS_USD = { free: 2, none: PLANS.cheap.aiCapUsd, cheap: PLANS.cheap.aiCapUsd, pro: PLANS.pro.aiCapUsd, studio: PLANS.studio.aiCapUsd };
export const VIDEOS_PER_MONTH = { cheap: PLANS.cheap.videosPerMonth, pro: PLANS.pro.videosPerMonth, studio: PLANS.studio.videosPerMonth };

/** USD per video, rounded to cents. Yearly is billed per year, shown per month. */
export function pricePerVideo(plan: PlanId, yearly: boolean): number {
  const p = PLANS[plan];
  const monthly = yearly ? p.priceYearlyUsd / 12 : p.priceMonthlyUsd;
  return Math.round((monthly / p.videosPerMonth) * 100) / 100;
}
