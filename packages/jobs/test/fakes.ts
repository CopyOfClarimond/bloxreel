import type { Metrics, Platform, PlatformAdapter, PublishInput, Tokens } from "@bloxreel/platforms";
import type {
  Db, Deps, KillSwitch, NudgeTarget, UnpaidTrialVideo, PostRow, RenewingSub, RunwayGame, SocialRow, StatsTarget, VideoRow, WeeklyTotals,
} from "../src/deps";

export const T0 = Date.parse("2026-12-14T09:00:00Z");

export const post = (o: Partial<PostRow> = {}): PostRow => ({
  id: "p1", userId: "u1", videoId: "v1", socialAccountId: "s1", platform: "tiktok", title: "t", caption: "c",
  hashtags: ["a"], platformOpts: {}, slotAt: T0 - 1000, status: "scheduled", platformPostId: null, attempts: 0, lastError: null, ...o,
});
export const video = (o: Partial<VideoRow> = {}): VideoRow => ({
  id: "v1", userId: "u1", gameId: "g1", status: "approved", recipe: {}, masterKey: "u/u1/v/v1/master.mp4", previewKey: null,
  bytes: 1000, durationS: 30, isTrial: false, hasAi: false, createdAt: T0 - 1000, ...o,
});
export const social = (o: Partial<SocialRow> = {}): SocialRow => ({
  id: "s1", userId: "u1", platform: "tiktok", platformUserId: "open1", handle: "h", accessEnc: "enc:acc",
  refreshEnc: "enc:ref", expiresAt: T0 + 3_600_000, status: "active", ...o,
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
  oldClips: { momentId: string; key: string }[] = [];
  deletedMoments: string[] = [];
  oldPreviews: { videoId: string; key: string }[] = [];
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
    return [...this.posts.values()].filter((p) => p.status === "scheduled" && p.slotAt !== null && p.slotAt <= now && p.socialAccountId).slice(0, limit);
  }
  async markPost(id: string, patch: Partial<PostRow>) { this.posts.set(id, { ...this.posts.get(id)!, ...patch }); }
  async listPostsForStats() { return this.statsTargets; }
  async insertMetric(postId: string, _u: string, checkpoint: string, metrics: Metrics) { this.metrics.push({ postId, checkpoint, metrics }); }
  async getSocial(id: string) { return this.socials.get(id) ?? null; }
  async markSocial(id: string, status: SocialRow["status"]) { this.socials.set(id, { ...this.socials.get(id)!, status }); }
  async saveTokens(id: string, t: { accessEnc: string; refreshEnc: string | null; expiresAt: number | null }) {
    this.socials.set(id, { ...this.socials.get(id)!, accessEnc: t.accessEnc, refreshEnc: t.refreshEnc, expiresAt: t.expiresAt });
  }
  async listSocialsExpiring(before: number) {
    return [...this.socials.values()].filter((s) => s.status === "active" && s.expiresAt !== null && s.expiresAt < before);
  }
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
  async markVideo(id: string, patch: Partial<VideoRow> & { error?: string | null }) {
    const { error: _e, ...rest } = patch;
    this.videos.set(id, { ...this.videos.get(id)!, ...rest });
  }
  async refundVideo(id: string) { this.refunds.push(id); return true; }
  async addUploadStrike() { return ++this.strikes; }
  async listClipKeys() { return this.clips; }
  async listStuckVideos() { return this.stuck; }
  async listOldRawClips() { return this.oldClips; }
  async deleteMoments(ids: string[]) { this.deletedMoments.push(...ids); }
  async listOldTrialPreviews() { return this.oldPreviews; }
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
  async setKillSwitch(v: KillSwitch) { this.kill = v; }
}

export class FakeAdapter implements PlatformAdapter {
  calls: PublishInput[] = [];
  refreshes = 0;
  publishImpl: (i: PublishInput) => Promise<{ platformPostId: string; status: "published" | "processing" }> =
    async () => ({ platformPostId: "plat1", status: "published" });
  constructor(public platform: Platform = "tiktok") {}
  async refresh(t: Tokens): Promise<Tokens> { this.refreshes++; return { ...t, accessToken: "new-acc", expiresAt: T0 + 86_400_000 }; }
  async publish(i: PublishInput) { this.calls.push(i); return this.publishImpl(i); }
  async stats(): Promise<Metrics> { return { views: 10, likes: 1, comments: 0, shares: 0 }; }
  async revoke() {}
}

export const platformError = (kind: string) => Object.assign(new Error(`tiktok: ${kind}`), { name: "PlatformError", kind });

export function makeDeps(over: Partial<Deps> = {}) {
  const db = new FakeDb();
  const adapter = new FakeAdapter();
  const sent: { template: string; to: string; data: object }[] = [];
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
    crypto: { encrypt: (p) => `enc:${p}`, decrypt: (b) => b.replace(/^enc:/, ""), keyVersion: 1 },
    sendEmail: async (template, to, data) => { sent.push({ template, to, data }); },
    brain: { writePostCopy: async () => {} },
    logger: { info() {}, warn() {}, error() {} },
    config: { maxUploadBytes: 200 * 1024 * 1024, dailySpendAlertUsd: 50, opsEmails: ["ops@x.io"] },
    now: () => T0,
    ...over,
  };
  db.posts.set("p1", post());
  db.videos.set("v1", video());
  db.socials.set("s1", social());
  return { deps, db, adapter, sent, deleted, deletedPrefixes };
}
