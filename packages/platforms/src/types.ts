export type Platform = "youtube" | "tiktok" | "instagram";

export interface PostMeta {
  title: string;
  description?: string;
  tags?: string[];
  /** Sets YouTube containsSyntheticMedia and TikTok videoMadeWithAi and Instagram isAiGenerated. */
  isAi?: boolean;
}

export interface PublishOpts {
  /** YouTube: public|unlisted|private. TikTok: a privacyLevel value; no default, user must pick (Business-app accounts accept PUBLIC_TO_EVERYONE only). */
  privacy?: string;
  disableComment?: boolean;
  disableDuet?: boolean;
  disableStitch?: boolean;
  brandContent?: boolean;
  brandOrganic?: boolean;
  categoryId?: string;
}

/** Optional fields are missing when the platform did not report them (yet), never a made-up 0. */
export interface Metrics {
  views: number;
  likes: number;
  comments: number;
  shares?: number;
  saves?: number;
  /** Unique viewers (TikTok, Instagram). */
  reach?: number;
  /** Followers or subscribers gained by this video (TikTok, YouTube). */
  followsGained?: number;
  /** Average watch time per play, seconds. */
  avgViewDurationS?: number;
  /** Average share of the video watched, percent. Loops can pass 100. */
  avgViewPct?: number;
  /** Views that reached the end, percent 0-100 (TikTok only). */
  completionPct?: number;
  /** Views that skipped within the first 3 s, percent 0-100 (Instagram only). */
  skipPct?: number;
  /** s = seconds into the video, pct = percent of viewers still watching. YouTube replays can pass 100. */
  retention?: { s: number; pct: number }[];
  /** Where views came from, percent 0-100 per source, e.g. forYou, search (TikTok only). */
  trafficSources?: Record<string, number>;
}

export interface StatsContext {
  /** Zernio account id (social_accounts.zernio_account_id). */
  accountId: string;
  /** Length of the posted video, seconds. null = use the length Zernio reports. */
  durationS: number | null;
  /** Time since the video went out. */
  ageMs: number;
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
  /** Same key on retry returns the first post, never a duplicate. Also stored as the post's externalId (max 255 chars). */
  idempotencyKey: string;
}

export interface PlatformAdapter {
  platform: Platform;
  publish(input: PublishInput): Promise<PublishResult>;
  checkStatus(postId: string): Promise<StatusResult>;
  /** The post that was sent with this idempotency key, or null when the platform has none. */
  find(idempotencyKey: string): Promise<(StatusResult & { platformPostId: string }) | null>;
  /** Takes back a post that has not gone out. Throws when it could not. */
  cancel(postId: string): Promise<void>;
  /** Without ctx: no YouTube insights calls. */
  stats(postId: string, ctx?: StatsContext): Promise<Metrics>;
}

export interface BaseConfig {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}
