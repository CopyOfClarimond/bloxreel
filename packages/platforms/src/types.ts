export type Platform = "youtube" | "tiktok" | "instagram";

export interface Tokens {
  accessToken: string;
  refreshToken?: string;
  /** epoch ms */
  expiresAt?: number;
  /** Instagram: ig-user-id. TikTok: open_id. */
  accountId?: string;
}

export interface VideoInput {
  sizeBytes: number;
  durationS: number;
  /** Bytes [start, end), end exclusive. Streams from R2 so the file is never fully in memory. */
  read?: (start: number, end: number) => Promise<Uint8Array>;
  /** Instagram only: signed URL Meta fetches itself. */
  url?: string;
}

export interface PostMeta {
  title: string;
  description?: string;
  tags?: string[];
  /** Sets YouTube containsSyntheticMedia and TikTok is_aigc. */
  isAi?: boolean;
}

export interface PublishOpts {
  /** YouTube: public|unlisted|private. TikTok: a privacy_level value; no default, user must pick. */
  privacy?: string;
  disableComment?: boolean;
  disableDuet?: boolean;
  disableStitch?: boolean;
  brandContent?: boolean;
  brandOrganic?: boolean;
  categoryId?: string;
}

export interface Metrics {
  views: number;
  likes: number;
  comments: number;
  shares: number;
  avgViewDurationS?: number;
  saves?: number;
}

export interface PublishResult {
  platformPostId: string;
  status: "published" | "processing";
}

export interface StatusResult {
  status: "published" | "processing" | "failed";
  /** TikTok: public video id once available (publish_id is not the video id). */
  platformPostId?: string;
  reason?: string;
}

export interface PublishInput {
  tokens: Tokens;
  video: VideoInput;
  meta: PostMeta;
  opts?: PublishOpts;
}

export interface PlatformAdapter {
  platform: Platform;
  refresh(tokens: Tokens): Promise<Tokens>;
  publish(input: PublishInput): Promise<PublishResult>;
  checkStatus?(tokens: Tokens, id: string): Promise<StatusResult>;
  stats(tokens: Tokens, platformPostId: string): Promise<Metrics>;
  revoke(tokens: Tokens): Promise<void>;
}

export interface BaseConfig {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}
