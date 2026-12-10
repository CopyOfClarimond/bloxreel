import type { Platform } from "./status";

export const PLATFORM_RULES: Record<
  Platform,
  { label: string; captionMax: number; titleMax: number | null; maxHashtags: number; maxVideoSeconds: number }
> = {
  tiktok: { label: "TikTok", captionMax: 2200, titleMax: null, maxHashtags: 15, maxVideoSeconds: 600 },
  // YouTube: title and description are separate fields.
  youtube: { label: "YouTube Shorts", captionMax: 5000, titleMax: 100, maxHashtags: 15, maxVideoSeconds: 180 },
  instagram: { label: "Instagram Reels", captionMax: 2200, titleMax: null, maxHashtags: 30, maxVideoSeconds: 900 },
};

export const TIKTOK_PRIVACY = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"] as const;
