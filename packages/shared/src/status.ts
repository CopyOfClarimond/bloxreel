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

export const VIDEO_TYPES = ["gameplay_highlight", "progression", "ai_hook"] as const;
export type VideoType = (typeof VIDEO_TYPES)[number];
