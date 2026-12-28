import type { Metrics, Platform, PlatformAdapter, PublishInput, StatusResult } from "@bloxreel/platforms";
import type {
  ApproveResult, CloseResult, Db, Deps, DraftPost, GamePosting, KillSwitch, NudgeTarget, UnpaidTrialVideo, PostRow, RenewingSub, RunwayGame, SocialRow, StatsTarget, VideoRow, WeeklyTotals,
} from "../src/deps";

export const T0 = Date.parse("2026-12-14T09:00:00Z");

export const post = (o: Partial<PostRow> = {}): PostRow => ({
  id: "p1", userId: "u1", videoId: "v1", socialAccountId: "s1", platform: "tiktok", title: "t", caption: "c",
  hashtags: ["a"], platformOpts: {}, slotAt: T0 - 1000, status: "scheduled", platformPostId: null, attempts: 0, lastError: null, ...o,
});
export const video = (o: Partial<VideoRow> = {}): VideoRow => ({
  id: "v1", userId: "u1", gameId: "g1", status: "approved", recipe: {}, masterKey: "u/u1/v/v1/master.mp4", previewKey: null,
  bytes: 1000, durationS: 30, isTrial: false, createdAt: T0 - 1000, ...o,
});
export const social = (o: Partial<SocialRow> = {}): SocialRow => ({
  id: "s1", userId: "u1", platform: "tiktok", platformUserId: "open1", zernioAccountId: "zacc1", handle: "h", status: "active", ...o,
});

export class FakeDb implements Db {
  posts = new Map<string, PostRow>();
  videos = new Map<string, VideoRow>();
  socials = new Map<string, SocialRow>();
  users = new Map<string, { id: string; email: string; blockedAt: number | null }>([["u1", { id: "u1", email: "u1@x.io", blockedAt: null }]]);
  emails = new Set<string>();
  emailTimes = new Map<string, number>();
  onces = new Set<string>();
  metrics: { postId: string; checkpoint: string; metrics: Metrics }[] = [];
  refunds: string[] = [];
  strikes = 0;
  audits: string[] = [];
  statsTargets: StatsTarget[] = [];
  oldClips: { momentId: string; key: string; voiceDir: string }[] = [];
  deletedMoments: string[] = [];
  oldPreviews: { videoId: string; keys: string[]; gone: boolean }[] = [];
  softDeleted: string[] = [];
  hardDeleted: string[] = [];
  renewing: RenewingSub[] = [];
  runway: RunwayGame[] = [];
  weekly: WeeklyTotals[] = [];
  spend = 0;
  kill: KillSwitch = "none";
  stuck: VideoRow[] = [];
  clips: { clipId: string; key: string }[] = [];
  now = () => T0;

  async getPost(id: string) { return this.posts.get(id) ?? null; }
  async getDuePosts(now: number, limit: number) {
    return [...this.posts.values()].filter((p) => p.status === "scheduled" && p.slotAt !== null && p.slotAt <= now).slice(0, limit);
  }
  async markPost(id: string, patch: Partial<PostRow>) { this.posts.set(id, { ...this.posts.get(id)!, ...patch }); }
  runs = new Map<string, string>();
  async claimPost(id: string, runId: string) {
    const p = this.posts.get(id);
    const due = p?.status === "scheduled" && p.slotAt !== null && p.slotAt <= this.now();
    if (!p || !(due || (p.status === "publishing" && this.runs.get(id) === runId))) return false;
    this.runs.set(id, runId);
    this.posts.set(id, { ...p, status: "publishing", attempts: p.attempts + 1, lastError: null });
    return true;
  }
  async listStuckPosts() { return [...this.posts.values()].filter((p) => p.status === "publishing"); }
  async listPostsForStats() { return this.statsTargets; }
  async listFailedPosts() { return [...this.posts.values()].filter((p) => p.status === "failed" || p.status === "needs_reconnect"); }
  youtubeForgotten: number[] = [];
  async forgetOldYoutubeStats(before: number) { this.youtubeForgotten.push(before); }
  older = new Set<string>();
  async settleVersions(id: string) { return !this.older.has(id); }
  async insertMetric(postId: string, _u: string, checkpoint: string, metrics: Metrics) { this.metrics.push({ postId, checkpoint, metrics }); }
  async getSocial(id: string) { return this.socials.get(id) ?? null; }
  async markSocial(id: string, status: SocialRow["status"]) { this.socials.set(id, { ...this.socials.get(id)!, status }); }
  staleSocials: { id: string; userId: string; zernioAccountId: string | null }[] = [];
  async listStaleSocials() { return this.staleSocials; }
  disconnected: string[] = [];
  async disconnectSocials(_u: string, ids: string[]) { this.disconnected.push(...ids); }
  async listSocialProfiles() { return ["prof1"]; }
  async knownZernioIds(ids: string[]) { return new Set(ids.filter((id) => [...this.socials.values()].some((s) => s.zernioAccountId === id))); }
  async forgetOrphanStats() {}
  mailOff = new Set<string>();
  async optionalMailToken(id: string) { return this.mailOff.has(id) ? null : `tok-${id}`; }
  async getUser(id: string) { return this.users.get(id) ?? null; }
  async claimEmail(u: string, k: string, r: string) {
    const key = `${u}|${k}|${r}`;
    if (this.emails.has(key)) return false;
    this.emails.add(key); this.emailTimes.set(key, this.now());
    return true;
  }
  async unclaimEmail(u: string, k: string, r: string) { this.emails.delete(`${u}|${k}|${r}`); }
  async emailSentSince(u: string, k: string, prefix: string, since: number) {
    return [...this.emailTimes].some(([key, t]) => key.startsWith(`${u}|${k}|${prefix}`) && t >= since);
  }
  async claimOnce(key: string) { if (this.onces.has(key)) return false; this.onces.add(key); return true; }
  async audit(_u: string | null, action: string) { this.audits.push(action); }
  async getVideo(id: string) { return this.videos.get(id) ?? null; }
  async markVideo(id: string, patch: Partial<VideoRow> & { error?: string | null }, onlyIf?: string[]) {
    const { error: _e, ...rest } = patch;
    const v = this.videos.get(id)!;
    if (onlyIf && !onlyIf.includes(v.status)) return false;
    this.videos.set(id, { ...v, ...rest });
    return true;
  }
  closes: { id: string; cap: number | null }[] = [];
  async closeVideo(id: string, from: string[], _r: string, cap: number | null): Promise<CloseResult> {
    const v = this.videos.get(id);
    if (!v) return "not_found";
    if (!from.includes(v.status)) return "bad_status";
    this.closes.push({ id, cap });
    this.refunds.push(id);
    this.videos.set(id, { ...v, status: "failed" });
    return "ok";
  }
  paid = false;
  async hasPaid() { return this.paid; }
  async listReadyVideos() { return [...this.videos.values()].filter((v) => v.status === "ready").map((v) => v.id); }
  posting: GamePosting = { gameName: "Pet Hatch!", autopilot: false, platforms: ["youtube", "tiktok"], times: ["18:00"], perDay: 1, timezone: "UTC", introTemplate: false };
  async getGamePosting() { return this.posting; }
  slots: number[] = [];
  async listGameSlots() { return this.slots; }
  drafts: DraftPost[] = [];
  async createDraftPosts(_v: VideoRow, drafts: DraftPost[]) {
    for (const p of drafts) if (!this.drafts.some((x) => x.platform === p.platform)) this.drafts.push(p);
  }
  approveResults: ApproveResult[] = [];
  approved: number[] = [];
  async approveVideo(_u: string, id: string, slotAt: number): Promise<ApproveResult> {
    const r = this.approveResults.shift() ?? "ok";
    if (r === "ok") {
      this.approved.push(slotAt);
      this.videos.set(id, { ...this.videos.get(id)!, status: "approved" });
    }
    return r;
  }
  deadMasters: { videoId: string; keys: string[] }[] = [];
  finished: string[] = [];
  async finishRevision(id: string) { this.finished.push(id); return true; }
  async listDeadMasters() { return this.deadMasters; }
  trash: { id: number; prefix: string }[] = [];
  async listTrash() { return this.trash; }
  async deleteTrash(id: number) { this.trash = this.trash.filter((t) => t.id !== id); }
  async grantYearlyCredits() { return 0; }
  async addUploadStrike() { return ++this.strikes; }
  async clearUploadStrikes() { this.strikes = 0; }
  deletedSubs: { userId: string; subId: string }[] = [];
  async listDeletedSubs() { return this.deletedSubs; }
  async markSubCanceled(subId: string) { this.deletedSubs = this.deletedSubs.filter((s) => s.subId !== subId); }
  async listClipKeys() { return this.clips; }
  stuckAsked: { versionBefore: number } | null = null;
  async listStuckVideos(o: { versionBefore: number }) { this.stuckAsked = o; return this.stuck; }
  async listOldRawClips() { return this.oldClips; }
  async deleteMoments(ids: string[]) { this.deletedMoments.push(...ids); }
  async listOldTrialPreviews() { return this.oldPreviews; }
  leftover: { userId: string; profileId: string }[] = [];
  async listLeftoverProfiles() { return this.leftover; }
  async clearProfile(id: string) { this.leftover = this.leftover.filter((p) => p.userId !== id); }
  async listSoftDeletedUsers() { return this.softDeleted; }
  async hardDeleteUser(id: string) { this.hardDeleted.push(id); }
  async listRenewingSubs() { return this.renewing; }
  async listRunwayGames() { return this.runway; }
  async getWeeklyTotals() { return this.weekly; }
  async getAiSpendSince() { return this.spend; }
  nudges: NudgeTarget[] = [];
  unpaidTrials: UnpaidTrialVideo[] = [];
  winBack: { userId: string; email: string }[] = [];
  async listNudgeTargets() { return this.nudges; }
  async listUnpaidTrialVideos() { return this.unpaidTrials; }
  async listWinBackCandidates() { return this.winBack; }
  async getKillSwitch() { return this.kill; }
  killReason = "";
  killAt = 0;
  async setKillSwitch(v: KillSwitch, reason: string) { this.kill = v; this.killReason = reason; this.killAt = this.now(); }
  async clearSpendStop(before: number) {
    if (this.kill === "batches" && this.killReason.startsWith("daily AI spend ") && this.killAt < before) this.kill = "none";
  }
}

export class FakeAdapter implements PlatformAdapter {
  calls: PublishInput[] = [];
  statusImpl: () => Promise<StatusResult> = async () => ({ status: "processing" });
  publishImpl: (i: PublishInput) => Promise<{ platformPostId: string; status: "published" | "processing" }> =
    async () => ({ platformPostId: "plat1", status: "published" });
  constructor(public platform: Platform = "tiktok") {}
  async publish(i: PublishInput) { this.calls.push(i); return this.publishImpl(i); }
  async checkStatus() { return this.statusImpl(); }
  findImpl: (key: string) => Promise<(StatusResult & { platformPostId: string }) | null> = async () => null;
  found: string[] = [];
  async find(key: string) { this.found.push(key); return this.findImpl(key); }
  cancelImpl: (id: string) => Promise<void> = async () => {};
  cancelled: string[] = [];
  async cancel(id: string) { await this.cancelImpl(id); this.cancelled.push(id); }
  statsCtx: unknown[] = [];
  async stats(_id: string, ctx?: unknown): Promise<Metrics> { this.statsCtx.push(ctx); return { views: 10, likes: 1, comments: 0, shares: 0 }; }
}

export const platformError = (kind: string) => Object.assign(new Error(`tiktok: ${kind}`), { name: "PlatformError", kind });

export function makeDeps(over: Partial<Deps> = {}) {
  const db = new FakeDb();
  const adapter = new FakeAdapter();
  const sent: { template: string; to: string; data: object; unsubToken?: string }[] = [];
  const deleted: string[] = [];
  const deletedPrefixes: string[] = [];
  const deps: Deps = {
    db,
    storage: {
      signedGetUrl: async (k, ttl) => `https://signed/${k}?ttl=${ttl}`,
      read: async () => new Uint8Array(1),
      headObject: async () => ({ size: 1000 }),
      deleteObject: async (k) => { deleted.push(k); },
      deletePrefix: async (p) => { deletedPrefixes.push(p); },
      download: async () => {},
      upload: async () => {},
    },
    media: {
      withTempDir: (fn) => fn("/tmp/x"),
      validate: async () => ({ ok: true, problems: [], durationS: 30 }),
      renderTrial: async () => ({ durationS: 20 }),
    },
    platforms: { tiktok: adapter, youtube: new FakeAdapter("youtube"), instagram: new FakeAdapter("instagram") },
    deleteSocialProfile: async () => {},
    zernioAccounts: { list: async () => [], remove: async () => {} },
    cancelSubscription: async () => {},
    sendEmail: async (template, to, data, unsubToken) => { sent.push({ template, to, data, unsubToken }); },
    brain: { writePostCopy: async () => {} },
    logger: { info() {}, warn() {}, error() {} },
    config: { maxUploadBytes: 200 * 1024 * 1024, dailySpendAlertUsd: 50, opsEmails: ["ops@x.io"], postingEnabled: true },
    now: () => T0,
    ...over,
  };
  db.posts.set("p1", post());
  db.videos.set("v1", video());
  db.socials.set("s1", social());
  return { deps, db, adapter, sent, deleted, deletedPrefixes };
}
