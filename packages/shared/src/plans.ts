/** Prices: the owner's table of 2026-12-12; what each plan unlocks: 2026-12-28. `cheap` is the id of Starter in the database and at Paddle.
 *  revisions = "change something" per video; learns = lessons and drop-offs from the game's own stats; freshIdeas = ideas researched every week; ownIdeas = the user says what to make. */
export const PLANS = {
  cheap: { label: "Starter", priceMonthlyUsd: 29, priceYearlyUsd: 290, videosPerMonth: 30, revisions: 1, postsPerDay: 1, learns: false, freshIdeas: false, ownIdeas: false, maxGames: 2, socialSets: 1, aiCapUsd: 12, storageGb: 5 },
  pro: { label: "Pro", priceMonthlyUsd: 49, priceYearlyUsd: 490, videosPerMonth: 60, revisions: 3, postsPerDay: 2, learns: true, freshIdeas: true, ownIdeas: false, maxGames: 3, socialSets: 1, aiCapUsd: 22, storageGb: 10 },
  studio: { label: "Studio", priceMonthlyUsd: 99, priceYearlyUsd: 990, videosPerMonth: 120, revisions: 5, postsPerDay: 3, learns: true, freshIdeas: true, ownIdeas: true, maxGames: Infinity, socialSets: 2, aiCapUsd: 42, storageGb: 20 },
} as const;

export type PlanId = keyof typeof PLANS;
export const PLAN_IDS = ["cheap", "pro", "studio"] as const satisfies readonly PlanId[];
export const isPlanId = (x: unknown): x is PlanId => PLAN_IDS.includes(x as PlanId);

/** Without a plan: videos per account in total, watermarked, to watch and download: one filmed, the others are new versions of it. claim_trial() in the database grants the same number. */
export const FREE = { videos: 3, maxGames: 1, storageGb: 2 } as const;

/** Posts a day and game; a saved number above it (after a downgrade) counts as this. */
export const postsPerDay = (plan: PlanId | null): number => (plan ? PLANS[plan].postsPerDay : 1);
export const learns = (plan: PlanId | null): boolean => !!plan && PLANS[plan].learns;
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
  maxUploadStrikes: 3,
  /** The recipe is enough to render the video at home, so refunds after it are limited. */
  refundsAfterRecipePerDay: 5,
  videoSeconds: { min: 12, max: 60 },
  trialPreviewDeleteDays: 7,
  rawRetentionDays: 30,
  staleReservationHours: 3,
  agentMaxStepsPerVideo: 60,
  /** About twice the average video ($0.19 measured), so one difficult video cannot eat a month. */
  agentMaxUsdPerVideo: 0.35,
  /** Unlimited games still need an end for a script that adds them in a loop. */
  maxGamesPerAccount: 500,
  /** Used when AI_DAILY_ALERT_USD is not set. All AI stops for the day at twice the alert. */
  aiDailyAlertUsd: 50,
  toolResultMaxBytes: 50_000,
  /** What a user may write to change a video, and how many texts we read a day (each costs an AI call). */
  wishMaxChars: 300,
  wishesPerDay: 10,
} as const;

/** AI spend per user and month in USD: every video of the plan at its measured cost (COSTS.md) plus a few game scans. Past it videos get the stories written without AI.
 *  `free` = never had a paid video, `none` = paid before, no plan now, `pack` = added for each pack video used. */
export const AI_CAPS_USD = { free: 2, none: 3, pack: 0.35, cheap: PLANS.cheap.aiCapUsd, pro: PLANS.pro.aiCapUsd, studio: PLANS.studio.aiCapUsd };
export const VIDEOS_PER_MONTH = { cheap: PLANS.cheap.videosPerMonth, pro: PLANS.pro.videosPerMonth, studio: PLANS.studio.videosPerMonth };

/** USD per video, rounded to cents. Yearly is billed per year, shown per month. */
export function pricePerVideo(plan: PlanId, yearly: boolean): number {
  const p = PLANS[plan];
  const monthly = yearly ? p.priceYearlyUsd / 12 : p.priceMonthlyUsd;
  return Math.round((monthly / p.videosPerMonth) * 100) / 100;
}
