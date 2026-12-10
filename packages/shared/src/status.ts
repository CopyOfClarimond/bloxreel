export const VIDEO_STATUSES = [
  "reserved", "recording", "uploading", "validating", "ready", "awaiting_approval",
  "approved", "posted", "failed", "refunded", "rejected",
] as const;
export type VideoStatus = (typeof VIDEO_STATUSES)[number];

export const POST_STATUSES = [
  "draft", "scheduled", "publishing", "published", "failed", "needs_reconnect", "cancelled",
] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export const PLATFORMS = ["youtube", "tiktok", "instagram"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const SUBSCRIPTION_STATUSES = ["active", "past_due", "paused", "canceled"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const CREDIT_BUCKETS = ["plan", "pack", "trial", "referral"] as const;
export type CreditBucket = (typeof CREDIT_BUCKETS)[number];

export const VIDEO_TYPES = ["gameplay_highlight", "progression", "ai_hook"] as const;
export type VideoType = (typeof VIDEO_TYPES)[number];
