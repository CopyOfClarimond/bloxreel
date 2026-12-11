import type { Metrics, Platform, PlatformAdapter, PublishOpts } from "@bloxreel/platforms";

/** All timestamps are epoch ms. */
export type KillSwitch = "none" | "batches" | "signups" | "all";

export interface PostRow {
  id: string;
  userId: string;
  videoId: string;
  socialAccountId: string | null;
  platform: Platform;
  title: string | null;
  caption: string | null;
  hashtags: string[];
  platformOpts: PublishOpts;
  slotAt: number | null;
  status: string;
  platformPostId: string | null;
  attempts: number;
  lastError: string | null;
}

export interface VideoRow {
  id: string;
  userId: string;
  gameId: string;
  status: string;
  recipe: unknown;
  masterKey: string | null;
  previewKey: string | null;
  bytes: number | null;
  durationS: number | null;
  isTrial: boolean;
  hasAi: boolean;
  createdAt: number;
}

export interface SocialRow {
  id: string;
  userId: string;
  platform: Platform;
  platformUserId: string;
  handle: string | null;
  accessEnc: string | null;
  refreshEnc: string | null;
  expiresAt: number | null;
  status: "active" | "needs_reconnect" | "revoked";
}

export interface UserRow {
  id: string;
  email: string;
  blockedAt: number | null;
}

export interface StatsTarget {
  post: PostRow;
  /** Most recent post_stats.fetched_at over all checkpoints. */
  lastStatsAt: number | null;
}

export interface RenewingSub {
  subId: string;
  userId: string;
  email: string;
  plan: string;
  periodEnd: number;
}

export interface RunwayGame {
  gameId: string;
  gameName: string;
  userId: string;
  email: string;
  /** Latest slot among the game's scheduled posts, null if none. */
  lastSlotAt: number | null;
}

export interface WeeklyTotals {
  userId: string;
  email: string;
  posts: number;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  bestTitle: string | null;
  bestViews: number;
  scheduledNextWeek?: number;
}

export interface NudgeTarget {
  userId: string;
  email: string;
  step: "install" | "first_video";
  /** When the user's wait began: sign-up for install, first device link for first_video. */
  sinceMs: number;
}

export interface UnpaidTrialVideo {
  userId: string;
  email: string;
  videoId: string;
  createdAt: number;
}

export interface Db {
  getPost(id: string): Promise<PostRow | null>;
  getDuePosts(now: number, limit: number): Promise<PostRow[]>;
  markPost(id: string, patch: Partial<Pick<PostRow, "status" | "platformPostId" | "attempts" | "lastError">>): Promise<void>;
  listPostsForStats(sinceMs: number): Promise<StatsTarget[]>;
  insertMetric(postId: string, userId: string, checkpoint: "24h" | "72h" | "7d", metrics: Metrics): Promise<void>;

  getSocial(id: string): Promise<SocialRow | null>;
  markSocial(id: string, status: SocialRow["status"]): Promise<void>;
  saveTokens(id: string, t: { accessEnc: string; refreshEnc: string | null; expiresAt: number | null; keyVersion: number }): Promise<void>;
  /** Active accounts whose access token expires before `beforeMs`. */
  listSocialsExpiring(beforeMs: number): Promise<SocialRow[]>;

  getUser(id: string): Promise<UserRow | null>;
  /** True if the row was newly inserted (email_log unique user+kind+ref). */
  claimEmail(userId: string, kind: string, ref: string): Promise<boolean>;
  unclaimEmail(userId: string, kind: string, ref: string): Promise<void>;
  /** True if an email_log row for user+kind with ref starting `refPrefix` was sent at/after sinceMs. */
  emailSentSince(userId: string, kind: string, refPrefix: string, sinceMs: number): Promise<boolean>;
  /** Dedupe key for user-less (ops) mail. True if newly claimed. */
  claimOnce(key: string): Promise<boolean>;
  audit(userId: string | null, action: string, meta?: Record<string, unknown>): Promise<void>;

  getVideo(id: string): Promise<VideoRow | null>;
  markVideo(id: string, patch: Partial<Pick<VideoRow, "status" | "masterKey" | "previewKey" | "bytes" | "durationS">> & { error?: string | null }): Promise<void>;
  /** Idempotent: refund_video() writes ref 'refund:'||id once. */
  refundVideo(videoId: string, reason: string): Promise<boolean>;
  /** Returns the new strike count. */
  addUploadStrike(userId: string): Promise<number>;
  listClipKeys(videoId: string): Promise<{ clipId: string; key: string }[]>;
  listStuckVideos(o: { processingBefore: number; recordingBefore: number }): Promise<VideoRow[]>;

  listOldRawClips(beforeMs: number): Promise<{ momentId: string; key: string }[]>;
  deleteMoments(ids: string[]): Promise<void>;
  listOldTrialPreviews(beforeMs: number): Promise<{ videoId: string; key: string }[]>;
  listSoftDeletedUsers(beforeMs: number): Promise<string[]>;
  hardDeleteUser(userId: string): Promise<void>;

  listRenewingSubs(fromMs: number, toMs: number): Promise<RenewingSub[]>;
  listRunwayGames(): Promise<RunwayGame[]>;
  getWeeklyTotals(sinceMs: number): Promise<WeeklyTotals[]>;
  getAiSpendSince(sinceMs: number): Promise<number>;
  /** Users who never paid: no device yet (install) or a device but no video yet (first_video), starting at/after sinceMs. */
  listNudgeTargets(sinceMs: number): Promise<NudgeTarget[]>;
  /** Free (trial) videos that are ready, were made in [fromMs, toMs), and whose owner never had a subscription. */
  listUnpaidTrialVideos(fromMs: number, toMs: number): Promise<UnpaidTrialVideo[]>;
  /** Users whose only subscriptions are canceled, the latest ending in [fromMs, toMs). */
  listWinBackCandidates(fromMs: number, toMs: number): Promise<{ userId: string; email: string }[]>;
  getKillSwitch(): Promise<KillSwitch>;
  setKillSwitch(v: KillSwitch, reason: string): Promise<void>;
}

export interface Storage {
  signedGetUrl(key: string, ttlS: number): Promise<string>;
  /** Bytes [start, end), end exclusive. */
  read(key: string, start: number, end: number): Promise<Uint8Array>;
  headObject(key: string): Promise<{ size: number } | null>;
  deleteObject(key: string): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
  download(key: string, destPath: string): Promise<void>;
  upload(srcPath: string, key: string, contentType: string): Promise<void>;
}

/** Wraps @bloxreel/editor so logic never touches ffmpeg. */
export interface Media {
  withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T>;
  /** probe + validateOutput on a local file. */
  validate(path: string): Promise<{ ok: boolean; problems: string[]; durationS: number }>;
  /** planEdit + render: preview (watermarked, 540p) and master from the same recipe. */
  renderTrial(a: {
    recipe: unknown;
    clips: { clipId: string; path: string }[];
    watermark: { text: string; accountCode: string };
    previewOut: string;
    masterOut: string;
  }): Promise<{ durationS: number }>;
}

export interface Crypto {
  encrypt(plain: string): string;
  decrypt(blob: string): string;
  keyVersion: number;
}

export type SendEmail = (template: string, to: string, data: object) => Promise<void>;

/** Local minimal view of packages/brain. */
export interface Brain {
  /** Writes per-platform title/caption/hashtags onto the video's draft posts. */
  writePostCopy(videoId: string): Promise<void>;
}

export interface Logger {
  info(msg: string, data?: object): void;
  warn(msg: string, data?: object): void;
  error(msg: string, data?: object): void;
}

export interface JobConfig {
  maxUploadBytes: number;
  dailySpendAlertUsd: number;
  opsEmails: string[];
}

export interface Deps {
  db: Db;
  storage: Storage;
  media: Media;
  platforms: Record<Platform, PlatformAdapter>;
  crypto: Crypto;
  sendEmail: SendEmail;
  brain: Brain;
  logger: Logger;
  config: JobConfig;
  now(): number;
}
