import { describe, expect, it } from "vitest";
import { dueToDispatch } from "../src/logic/dispatch";
import { lifecycle, cleanupFailed } from "../src/logic/lifecycle";
import { publishPost } from "../src/logic/publish";
import { renewalReminders, runwayAlerts } from "../src/logic/reminders";
import { spendWatch } from "../src/logic/spend";
import { checkpointFor, pullStats, statsIntervalMs } from "../src/logic/stats";
import { checkPostStatus } from "../src/logic/status";
import { validateVideo } from "../src/logic/validate";
import { renderTrial } from "../src/logic/render-trial";
import { FakeAdapter, T0, makeDeps, platformError, post, social, video } from "./fakes";

const H = 3_600_000;
const D = 24 * H;

describe("publish-post", () => {
  it("publishes, stores platform id, marks video posted", async () => {
    const { deps, db, adapter } = makeDeps();
    const r = await publishPost(deps, "p1");
    expect(r).toEqual({ state: "published", platformPostId: "plat1" });
    expect(db.posts.get("p1")).toMatchObject({ status: "published", platformPostId: "plat1", attempts: 1 });
    expect(db.videos.get("v1")!.status).toBe("posted");
    expect(adapter.calls[0]).toMatchObject({ accountId: "zacc1", idempotencyKey: "bloxreel-post-p1" });
    expect(adapter.calls[0]!.videoUrl).toContain("u/u1/v/v1/master.mp4");
  });

  it("does nothing without a Zernio key", async () => {
    const { deps, db, adapter } = makeDeps();
    deps.config.postingEnabled = false;
    expect(await publishPost(deps, "p1")).toEqual({ state: "skipped", reason: "posting_not_configured" });
    expect(db.posts.get("p1")!.status).toBe("scheduled");
    expect(adapter.calls).toHaveLength(0);
  });

  it("processing result keeps post publishing", async () => {
    const { deps, db, adapter } = makeDeps();
    adapter.publishImpl = async () => ({ platformPostId: "pub9", status: "processing" });
    expect((await publishPost(deps, "p1")).state).toBe("processing");
    expect(db.posts.get("p1")).toMatchObject({ status: "publishing", platformPostId: "pub9" });
  });

  it("auth error: needs_reconnect, one email per social per day", async () => {
    const { deps, db, adapter, sent } = makeDeps();
    adapter.publishImpl = async () => { throw platformError("auth"); };
    expect((await publishPost(deps, "p1")).state).toBe("blocked_auth");
    expect(db.socials.get("s1")!.status).toBe("needs_reconnect");
    expect(db.posts.get("p1")!.status).toBe("needs_reconnect");
    // second post on the same social, same day: no second email
    db.socials.set("s1", social());
    db.posts.set("p2", post({ id: "p2", videoId: "v1" }));
    await publishPost(deps, "p2");
    expect(sent.filter((e) => e.template === "reconnect_needed")).toHaveLength(1);
  });

  it("transient and rate_limit rethrow for retry and keep the post", async () => {
    for (const kind of ["transient", "rate_limit"]) {
      const { deps, db, adapter } = makeDeps();
      adapter.publishImpl = async () => { throw platformError(kind); };
      await expect(publishPost(deps, "p1")).rejects.toThrow();
      expect(db.posts.get("p1")!.status).toBe("publishing");
    }
  });

  it("invalid fails the post and emails", async () => {
    const { deps, db, adapter, sent } = makeDeps();
    adapter.publishImpl = async () => { throw platformError("invalid"); };
    expect((await publishPost(deps, "p1")).state).toBe("failed");
    expect(db.posts.get("p1")!.status).toBe("failed");
    expect(sent.map((e) => e.template)).toEqual(["post_failed"]);
  });

  it("kill switch all blocks and leaves post scheduled", async () => {
    const { deps, db, adapter } = makeDeps();
    db.kill = "all";
    expect(await publishPost(deps, "p1")).toEqual({ state: "skipped", reason: "kill_switch" });
    expect(db.posts.get("p1")!.status).toBe("scheduled");
    expect(adapter.calls).toHaveLength(0);
  });

  it("blocked account is refused", async () => {
    const { deps, db, adapter } = makeDeps();
    db.users.set("u1", { id: "u1", email: "e", blockedAt: 1 });
    expect((await publishPost(deps, "p1")).state).toBe("skipped");
    expect(adapter.calls).toHaveLength(0);
  });

  it("auth error flags the account and keeps the post for reconnect", async () => {
    const { deps, db, adapter, sent } = makeDeps();
    adapter.publishImpl = async () => { throw platformError("auth"); };
    expect((await publishPost(deps, "p1")).state).toBe("blocked_auth");
    expect(db.posts.get("p1")!.status).toBe("needs_reconnect");
    expect(db.socials.get("s1")!.status).toBe("needs_reconnect");
    expect(sent.map((e) => e.template)).toEqual(["reconnect_needed"]);
  });
});

describe("dispatch-due-posts", () => {
  it("picks only due scheduled posts", async () => {
    const { deps, db } = makeDeps();
    db.posts.set("late", post({ id: "late", slotAt: T0 + H }));
    db.posts.set("done", post({ id: "done", status: "published" }));
    db.posts.set("nosoc", post({ id: "nosoc", socialAccountId: null }));
    const items = await dueToDispatch(deps);
    expect(items.map((i) => i.postId)).toEqual(["p1"]);
  });
});

describe("pull-stats", () => {
  it("cadence: hourly ≤2d, 6h ≤7d, daily after", () => {
    expect(statsIntervalMs(1 * D)).toBe(H);
    expect(statsIntervalMs(3 * D)).toBe(6 * H);
    expect(statsIntervalMs(10 * D)).toBe(D);
    expect(checkpointFor(1 * D)).toBe("24h");
    expect(checkpointFor(3 * D)).toBe("72h");
    expect(checkpointFor(10 * D)).toBe("7d");
  });

  it("fetches only posts that are due", async () => {
    const { deps, db } = makeDeps();
    const mk = (id: string, ageD: number, lastAgoH: number | null) => ({
      post: post({ id, status: "published", platformPostId: id, slotAt: T0 - ageD * D }),
      lastStatsAt: lastAgoH === null ? null : T0 - lastAgoH * H,
    });
    db.statsTargets = [mk("a", 1, 2), mk("b", 1, 0.5), mk("c", 3, 2), mk("d", 3, 7), mk("e", 10, 20), mk("f", 10, 25), mk("g", 1, null)];
    const r = await pullStats(deps);
    expect(db.metrics.map((m) => m.postId).sort()).toEqual(["a", "d", "f", "g"]);
    expect(r).toMatchObject({ fetched: 4, skipped: 3, failed: 0 });
  });
});

describe("check-post-status", () => {
  const publishing = (deps: ReturnType<typeof makeDeps>) => deps.db.posts.set("p1", post({ status: "publishing", platformPostId: "ZP1" }));
  it("published flips post and video; failed emails; processing waits", async () => {
    const m = makeDeps();
    publishing(m);
    expect((await checkPostStatus(m.deps, "p1", 1)).state).toBe("processing");
    m.adapter.statusImpl = async () => ({ status: "published" });
    expect((await checkPostStatus(m.deps, "p1", 2)).state).toBe("done");
    expect(m.db.posts.get("p1")).toMatchObject({ status: "published", platformPostId: "ZP1" });
    expect(m.db.videos.get("v1")!.status).toBe("posted");

    const f = makeDeps();
    publishing(f);
    f.adapter.statusImpl = async () => ({ status: "failed", reason: "too long" });
    expect((await checkPostStatus(f.deps, "p1", 1)).state).toBe("failed");
    expect(f.sent.map((e) => e.template)).toEqual(["post_failed"]);
  });

  it("skips without a Zernio key", async () => {
    const m = makeDeps();
    publishing(m);
    m.deps.config.postingEnabled = false;
    expect((await checkPostStatus(m.deps, "p1", 1)).state).toBe("skipped");
  });
});

describe("validate-video", () => {
  const uploading = () => video({ status: "uploading" });

  it("passes and marks ready", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", uploading());
    expect(await validateVideo(deps, "v1")).toEqual({ ok: true });
    expect(db.videos.get("v1")).toMatchObject({ status: "ready", durationS: 30 });
  });

  it("failure deletes the object, refunds, adds a strike", async () => {
    const { deps, db, deleted } = makeDeps();
    db.videos.set("v1", uploading());
    deps.media.validate = async () => ({ ok: false, problems: ["not 9:16"], durationS: 30 });
    const r = await validateVideo(deps, "v1");
    expect(r.ok).toBe(false);
    expect(deleted).toEqual(["u/u1/v/v1/master.mp4"]);
    expect(db.refunds).toEqual(["v1"]);
    expect(db.strikes).toBe(1);
    expect(db.videos.get("v1")!.status).toBe("failed");
  });

  it("oversize and size mismatch fail before download", async () => {
    const a = makeDeps();
    a.db.videos.set("v1", uploading());
    a.deps.storage.headObject = async () => ({ size: 300 * 1024 * 1024 });
    expect((await validateVideo(a.deps, "v1")).ok).toBe(false);
    const b = makeDeps();
    b.db.videos.set("v1", uploading());
    b.deps.storage.headObject = async () => ({ size: 999 });
    expect((await validateVideo(b.deps, "v1")).ok).toBe(false);
    expect(b.db.refunds).toEqual(["v1"]);
  });
});

describe("render-trial", () => {
  it("renders, uploads preview + master, marks ready", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", video({ isTrial: true, status: "uploading" }));
    db.clips = [{ clipId: "c1", key: "u/u1/clips/c1.mp4" }];
    const uploads: string[] = [];
    deps.storage.upload = async (_s, k) => { uploads.push(k); };
    expect((await renderTrial(deps, "v1")).ok).toBe(true);
    expect(uploads).toEqual(["u/u1/v/v1/master.mp4", "u/u1/v/v1/preview.mp4"]);
    expect(db.videos.get("v1")).toMatchObject({ status: "ready", previewKey: "u/u1/v/v1/preview.mp4" });
  });
});

describe("renewal-reminder", () => {
  it("is idempotent per subscription + period", async () => {
    const { deps, db, sent } = makeDeps();
    db.renewing = [{ subId: "sub1", userId: "u1", email: "u1@x.io", plan: "pro", interval: "month", periodEnd: T0 + 3 * D }];
    expect(await renewalReminders(deps)).toBe(1);
    expect(await renewalReminders(deps)).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data).toMatchObject({ interval: "month" });
    // next period is a new reminder
    db.renewing = [{ ...db.renewing[0]!, periodEnd: T0 + 33 * D }];
    expect(await renewalReminders(deps)).toBe(1);
  });
});

describe("runway-alert", () => {
  it("alerts at ≤3 days and throttles to once per 3 days", async () => {
    const { deps, db, sent } = makeDeps();
    db.runway = [
      { gameId: "g1", gameName: "G", userId: "u1", email: "e", lastSlotAt: T0 + 2 * D },
      { gameId: "g2", gameName: "H", userId: "u1", email: "e", lastSlotAt: T0 + 10 * D },
    ];
    expect(await runwayAlerts(deps)).toBe(1);
    expect(await runwayAlerts(deps)).toBe(0);
    expect(sent.filter((e) => e.template === "runway_low")).toHaveLength(1);
  });
});

describe("spend-watch", () => {
  it("emails at 1x without the kill switch, flips batches at 2x", async () => {
    const { deps, db, sent } = makeDeps();
    db.spend = 60;
    expect((await spendWatch(deps)).level).toBe(1);
    expect(db.kill).toBe("none");
    db.spend = 101;
    const r = await spendWatch(deps);
    expect(r).toMatchObject({ level: 2, killSwitchSet: true });
    expect(db.kill).toBe("batches");
    expect(sent.map((e) => e.template)).toEqual(["spend_alert", "spend_alert"]);
    await spendWatch(deps); // same day + level: no duplicate mail
    expect(sent).toHaveLength(2);
  });

  it("quiet below the line", async () => {
    const { deps, db, sent } = makeDeps();
    db.spend = 10;
    expect((await spendWatch(deps)).level).toBe(0);
    expect(sent).toHaveLength(0);
  });
});

describe("lifecycle + cleanup-failed", () => {
  it("deletes the selected keys and hard-deletes aged accounts", async () => {
    const { deps, db, deleted, deletedPrefixes } = makeDeps();
    db.oldClips = [{ momentId: "m1", key: "clip/1" }, { momentId: "m2", key: "clip/2" }];
    db.oldPreviews = [{ videoId: "v1", key: "prev/1" }];
    db.softDeleted = ["uX"];
    const r = await lifecycle(deps);
    expect(r).toEqual({ clips: 2, previews: 1, users: 1 });
    expect(deleted).toEqual(["clip/1", "clip/2", "prev/1"]);
    expect(db.deletedMoments).toEqual(["m1", "m2"]);
    expect(db.videos.get("v1")!.previewKey).toBeNull();
    expect(deletedPrefixes).toEqual(["u/uX/"]);
    expect(db.hardDeleted).toEqual(["uX"]);
  });

  it("stuck videos fail and refund", async () => {
    const { deps, db } = makeDeps();
    db.stuck = [video({ status: "validating" })];
    expect(await cleanupFailed(deps)).toBe(1);
    expect(db.videos.get("v1")!.status).toBe("failed");
    expect(db.refunds).toEqual(["v1"]);
  });
});

import { activationNudges, deletionWarnings, winBacks } from "../src/logic/nudges";

describe("nudges", () => {
  const H = 3_600_000;
  it("1 h and 24 h nudges, each once, nothing before 1 h", async () => {
    const { deps, db, sent } = makeDeps();
    db.nudges = [
      { userId: "u1", email: "u1@x.io", step: "install", sinceMs: T0 - 30 * 60_000 },
      { userId: "u1", email: "u1@x.io", step: "install", sinceMs: T0 - 2 * H },
      { userId: "u1", email: "u1@x.io", step: "first_video", sinceMs: T0 - 30 * H },
    ];
    expect(await activationNudges(deps)).toBe(2);
    expect(sent.map((s) => s.data)).toEqual([{ step: "install", hours: 1 }, { step: "first_video", hours: 24 }]);
    expect(await activationNudges(deps)).toBe(0);
  });
  it("blocked users get nothing", async () => {
    const { deps, db, sent } = makeDeps();
    db.users.set("u1", { id: "u1", email: "u1@x.io", blockedAt: 1 });
    db.nudges = [{ userId: "u1", email: "u1@x.io", step: "install", sinceMs: T0 - 2 * H }];
    expect(await activationNudges(deps)).toBe(0);
    expect(sent).toHaveLength(0);
  });
  it("deletion warning says day 7 and is sent once per video", async () => {
    const { deps, db, sent } = makeDeps();
    db.unpaidTrials = [{ userId: "u1", email: "u1@x.io", videoId: "v1", createdAt: Date.parse("2026-12-09T09:00:00Z") }];
    expect(await deletionWarnings(deps)).toBe(1);
    expect(sent[0]).toMatchObject({ template: "deletion_warning", data: { deleteDate: "Dec 16" } });
    expect(await deletionWarnings(deps)).toBe(0);
  });
  it("win-back once", async () => {
    const { deps, db, sent } = makeDeps();
    db.winBack = [{ userId: "u1", email: "u1@x.io" }];
    expect(await winBacks(deps)).toBe(1);
    expect(await winBacks(deps)).toBe(0);
    expect(sent[0]!.template).toBe("win_back");
  });
});
