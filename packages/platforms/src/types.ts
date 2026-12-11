export type Platform = "youtube" | "tiktok" | "instagram";

export interface PostMeta {
  title: string;
  description?: string;
  tags?: string[];
  /** Sets YouTube containsSyntheticMedia and TikTok video_made_with_ai. */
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
  /** The Zernio post id: status and stats are read with it. */
  platformPostId: string;
  status: "published" | "processing";
}

export interface StatusResult {
  status: "published" | "processing" | "failed";
  reason?: string;
}

export interface PublishInput {
  /** Zernio account id (social_accounts.zernio_account_id). */
  accountId: string;
  /** Public https URL of the master file (signed R2 URL). Zernio fetches it. */
  videoUrl: string;
  meta: PostMeta;
  opts?: PublishOpts;
  /** Same key on retry returns the first post, never a duplicate. */
  idempotencyKey: string;
}

export interface PlatformAdapter {
  platform: Platform;
  publish(input: PublishInput): Promise<PublishResult>;
  checkStatus(postId: string): Promise<StatusResult>;
  stats(postId: string): Promise<Metrics>;
}

export interface BaseConfig {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}
