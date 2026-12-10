export const PLANS = {
  cheap: { label: "Starter", priceMonthlyUsd: 29, priceYearlyUsd: 290, videosPerMonth: 30, aiVideosPerMonth: 0 },
  pro: { label: "Pro", priceMonthlyUsd: 49, priceYearlyUsd: 490, videosPerMonth: 30, aiVideosPerMonth: 10 },
} as const;

export type PlanId = keyof typeof PLANS;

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
  videoSeconds: { min: 15, max: 60 },
  trialPreviewDeleteDays: 7,
  rawRetentionDays: 30,
  staleReservationHours: 3,
  agentMaxStepsPerVideo: 60,
  agentMaxUsdPerVideo: 0.6,
  userMonthlyAiCapUsd: 40,
  toolResultMaxBytes: 50_000,
} as const;

/** USD per video, rounded to cents. Yearly is billed per year, shown per month. */
export function pricePerVideo(plan: PlanId, yearly: boolean): number {
  const p = PLANS[plan];
  const monthly = yearly ? p.priceYearlyUsd / 12 : p.priceMonthlyUsd;
  return Math.round((monthly / p.videosPerMonth) * 100) / 100;
}
