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
  /** Set on a new version of a video. */
  parentId?: string | null;
  createdAt: number;
}

export interface SocialRow {
  id: string;
  userId: string;
  platform: Platform;
  platformUserId: string;
  /** Zernio account id: what every publish, status and stats call uses. */
  zernioAccountId: string;
  handle: string | null;
  status: "active" | "needs_reconnect" | "revoked";
}

export interface UserRow {
  id: string;
  email: string;
  /** Blocked or deleted: nothing may be posted for this user. */
  blockedAt: number | null;
}

export interface StatsTarget {
  post: PostRow;
  /** Most recent post_stats.fetched_at over all checkpoints. */
  lastStatsAt: number | null;
  /** Everything known so far, merged over the checkpoints. */
  stored: Metrics | null;
  /** Length of the posted video, seconds. */
  durationS: number | null;
}

export interface RenewingSub {
  subId: string;
  userId: string;
  email: string;
  plan: string;
  interval: "month" | "year";
  periodEnd: number;
  /** A paused plan that starts (and charges) again on periodEnd. */
  resumes?: boolean;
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

export interface GamePosting {
  gameName: string;
  autopilot: boolean;
  platforms: Platform[];
  times: string[];
  perDay: number;
  timezone: string;
  /** The game's "Intro template" switch (paid plans): an animated title in front of the video. */
  introTemplate: boolean;
}

export interface DraftPost {
  platform: Platform;
  title: string | null;
  caption: string;
  hashtags: string[];
}

export type ApproveResult = "ok" | "slot_taken" | "no_accounts" | "tiktok_privacy" | "not_waiting" | "set_locked" | "new_version";
/** What close_video() answers; "capped" = closed without a refund (too many refunds after a recipe today). */
export type CloseResult = "ok" | "capped" | "bad_status" | "not_found";

export interface Db {
  getPost(id: string): Promise<PostRow | null>;
  getDuePosts(now: number, limit: number): Promise<PostRow[]>;
  /** Atomic scheduled -> publishing for one run (+1 attempt). True again for a retry of the same run, false for anyone else. */
  claimPost(id: string, runId: string): Promise<boolean>;
  /** Posts left in 'publishing' and untouched since beforeMs: their run died. */
  listStuckPosts(beforeMs: number): Promise<PostRow[]>;
  markPost(id: string, patch: Partial<Pick<PostRow, "status" | "platformPostId" | "attempts" | "lastError">>): Promise<void>;
  listPostsForStats(sinceMs: number): Promise<StatsTarget[]>;
  /** Posts marked 'failed' or 'needs_reconnect' since then. */
  listFailedPosts(sinceMs: number): Promise<PostRow[]>;
  /** Removes YouTube numbers not fetched since then. */
  forgetOldYoutubeStats(beforeMs: number): Promise<void>;
  insertMetric(postId: string, userId: string, checkpoint: "24h" | "72h" | "7d", metrics: Metrics): Promise<void>;

  getSocial(id: string): Promise<SocialRow | null>;
  markSocial(id: string, status: SocialRow["status"]): Promise<void>;
  /** Accounts to disconnect: dead YouTube logins and accounts of people who never paid (stale_socials). */
  listStaleSocials(): Promise<{ id: string; userId: string; zernioAccountId: string | null }[]>;
  /** Removes the accounts with their stats and what was learned from those. */
  disconnectSocials(userId: string, ids: string[]): Promise<void>;
  /** Zernio profiles of accounts that are not deleted. */
  listSocialProfiles(): Promise<string[]>;
  /** Which of these Zernio account ids we have a row for. */
  knownZernioIds(ids: string[]): Promise<Set<string>>;
  forgetOrphanStats(): Promise<void>;

  getUser(id: string): Promise<UserRow | null>;
  /** True if the row was newly inserted (email_log unique user+kind+ref). */
  claimEmail(userId: string, kind: string, ref: string): Promise<boolean>;
  /** The user's unsubscribe token; null = turned optional mail off (or is gone). */
  optionalMailToken(userId: string): Promise<string | null>;
  unclaimEmail(userId: string, kind: string, ref: string): Promise<void>;
  /** True if an email_log row for user+kind with ref starting `refPrefix` was sent at/after sinceMs. */
  emailSentSince(userId: string, kind: string, refPrefix: string, sinceMs: number): Promise<boolean>;
  /** Dedupe key for user-less (ops) mail. True if newly claimed. */
  claimOnce(key: string): Promise<boolean>;
  audit(userId: string | null, action: string, meta?: Record<string, unknown>): Promise<void>;

  getVideo(id: string): Promise<VideoRow | null>;
  /** With onlyIf the row changes only while its status is one of those. False = nothing changed. */
  markVideo(id: string, patch: Partial<Pick<VideoRow, "status" | "masterKey" | "previewKey" | "bytes" | "durationS">> & { error?: string | null; introS?: number }, onlyIf?: string[]): Promise<boolean>;
  /** Fail + refund in one transaction. cap = max refunds per day after a recipe was handed out, null = no limit. */
  closeVideo(videoId: string, from: string[], reason: string, cap: number | null): Promise<CloseResult>;
  /** Videos in 'ready' that may move on: every non-trial one, and free ones whose owner has paid. With userId: only that user's. */
  listReadyVideos(o: { before?: number; userId?: string }): Promise<string[]>;
  hasPaid(userId: string): Promise<boolean>;
  /** A paid new version is ready: the one it replaces is rejected if it still waits. */
  finishRevision(childId: string): Promise<boolean>;
  /** Free versions: true = this is the newest and moves on (the older ones are put away). */
  settleVersions(videoId: string): Promise<boolean>;
  getGamePosting(gameId: string): Promise<GamePosting>;
  /** Slots of the game's live posts from the last days on. */
  listGameSlots(gameId: string): Promise<number[]>;
  /** Keeps drafts that already exist (unique video + platform). */
  createDraftPosts(v: VideoRow, drafts: DraftPost[]): Promise<void>;
  approveVideo(userId: string, videoId: string, slotAt: number): Promise<ApproveResult>;
  /** Returns the new strike count. */
  addUploadStrike(userId: string): Promise<number>;
  clearUploadStrikes(userId: string): Promise<void>;
  listClipKeys(videoId: string): Promise<{ clipId: string; key: string }[]>;
  /** editingBefore applies to 'uploading' videos that already have a recipe: the PC is still rendering those. */
  listStuckVideos(o: { processingBefore: number; recordingBefore: number; editingBefore: number; /** A new version still without its plan. */ versionBefore: number }): Promise<VideoRow[]>;

  listOldRawClips(beforeMs: number): Promise<{ momentId: string; key: string; /** The video's recorded voice, deleted with its clips. */ voiceDir: string }[]>;
  deleteMoments(ids: string[]): Promise<void>;
  /** gone = nobody paid, so the clean video goes with the preview. */
  listOldTrialPreviews(beforeMs: number): Promise<{ videoId: string; keys: string[]; gone: boolean }[]>;
  /** Masters nobody needs: rejected/refunded/failed before closedBefore, or posted before postedBefore with no post still open (a failed one keeps it until heldBefore). */
  listDeadMasters(o: { closedBefore: number; postedBefore: number; heldBefore: number }): Promise<{ videoId: string; keys: string[] }[]>;
  /** Folders of deleted video rows. */
  listTrash(beforeMs: number): Promise<{ id: number; prefix: string }[]>;
  deleteTrash(id: number): Promise<void>;
  /** Deleted users whose profile at Zernio is not gone yet. */
  listLeftoverProfiles(): Promise<{ userId: string; profileId: string }[]>;
  clearProfile(userId: string): Promise<void>;
  listSoftDeletedUsers(beforeMs: number): Promise<string[]>;
  hardDeleteUser(userId: string): Promise<void>;
  /** Subscriptions of deleted accounts that Paddle may still charge. */
  listDeletedSubs(): Promise<{ userId: string; subId: string }[]>;
  markSubCanceled(subId: string): Promise<void>;

  /** Plans charged in [fromMs, toMs): renewals, and paused plans that start again. */
  listRenewingSubs(fromMs: number, toMs: number): Promise<RenewingSub[]>;
  listRunwayGames(): Promise<RunwayGame[]>;
  /** Monthly videos of yearly plans. Returns how many users got them. */
  grantYearlyCredits(): Promise<number>;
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
  /** Takes back a stop the spend check set before beforeMs. One set by a person stays. */
  clearSpendStop(beforeMs: number): Promise<void>;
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
    /** The recorded talk; its times are in recipe.spoken. */
    voicePath?: string;
    watermark?: { text: string; accountCode: string };
    /** Left out: only the master is rendered. */
    previewOut?: string;
    masterOut: string;
  }): Promise<{ durationS: number }>;
}

/** unsubToken: set on optional mail, becomes its unsubscribe link. */
export type SendEmail = (template: string, to: string, data: object, unsubToken?: string) => Promise<void>;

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
  /** False when ZERNIO_API_KEY is missing: posting, status checks and stats do nothing and posts stay scheduled. */
  postingEnabled: boolean;
}

export interface Deps {
  db: Db;
  storage: Storage;
  media: Media;
  platforms: Record<Platform, PlatformAdapter>;
  /** Removes a user's Zernio profile with its accounts. Throws while Zernio is still deleting the accounts (409). */
  deleteSocialProfile(profileId: string): Promise<void>;
  /** Accounts connected at Zernio itself. */
  zernioAccounts: { list(profileId: string): Promise<string[]>; remove(accountId: string): Promise<void> };
  sendEmail: SendEmail;
  /** Cancels at Paddle at once. Returns when the subscription is cancelled, also if it already was. */
  cancelSubscription(subId: string): Promise<void>;
  brain: Brain;
  logger: Logger;
  config: JobConfig;
  now(): number;
}
