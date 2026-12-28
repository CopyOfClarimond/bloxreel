import { describe, expect, it } from "vitest";
import { dueToDispatch } from "../src/logic/dispatch";
import { lifecycle, cleanupFailed } from "../src/logic/lifecycle";
import { publishPost, publishRetriesExhausted, recoverPosts, toPublishOpts } from "../src/logic/publish";
import { advanceReady, prepareForApproval } from "../src/logic/approve";
import { renewalReminders, runwayAlerts } from "../src/logic/reminders";
import { spendWatch } from "../src/logic/spend";
import { checkpointFor, pullStats, statsIntervalMs } from "../src/logic/stats";
import { checkPostStatus } from "../src/logic/status";
import { validateVideo } from "../src/logic/validate";
import { renderTrial } from "../src/logic/render-trial";
import { failVideo } from "../src/logic/common";
import { FakeAdapter, T0, makeDeps, platformError, post, social, video } from "./fakes";

const H = 3_600_000;
const D = 24 * H;

describe("publish-post", () => {
  it("publishes, stores platform id, marks video posted", async () => {
    const { deps, db, adapter } = makeDeps();
    const r = await publishPost(deps, "p1", "run1");
    expect(r).toEqual({ state: "published", platformPostId: "plat1" });
    expect(db.posts.get("p1")).toMatchObject({ status: "published", platformPostId: "plat1", attempts: 1 });
    expect(db.videos.get("v1")!.status).toBe("posted");
    expect(adapter.calls[0]).toMatchObject({ accountId: "zacc1", idempotencyKey: "bloxreel-post-p1" });
    expect(adapter.calls[0]!.videoUrl).toContain("u/u1/v/v1/master.mp4");
  });

  it("tells the platform when the voice is made by AI", async () => {
    for (const [recipe, isAi] of [[{ spoken: [] }, true], [{}, false]] as const) {
      const { deps, db, adapter } = makeDeps();
      db.videos.get("v1")!.recipe = recipe;
      await publishPost(deps, "p1", "run1");
      expect(adapter.calls[0]!.meta.isAi).toBe(isAi);
    }
  });

  it("does nothing without a Zernio key", async () => {
    const { deps, db, adapter } = makeDeps();
    deps.config.postingEnabled = false;
    expect(await publishPost(deps, "p1", "run1")).toEqual({ state: "skipped", reason: "posting_not_configured" });
    expect(db.posts.get("p1")!.status).toBe("scheduled");
    expect(adapter.calls).toHaveLength(0);
  });

  it("processing result keeps post publishing", async () => {
    const { deps, db, adapter } = makeDeps();
    adapter.publishImpl = async () => ({ platformPostId: "pub9", status: "processing" });
    expect((await publishPost(deps, "p1", "run1")).state).toBe("processing");
    expect(db.posts.get("p1")).toMatchObject({ status: "publishing", platformPostId: "pub9" });
  });

  it("auth error: needs_reconnect, one email per social per day", async () => {
    const { deps, db, adapter, sent } = makeDeps();
    adapter.publishImpl = async () => { throw platformError("auth"); };
    expect((await publishPost(deps, "p1", "run1")).state).toBe("blocked_auth");
    expect(db.socials.get("s1")!.status).toBe("needs_reconnect");
    expect(db.posts.get("p1")!.status).toBe("needs_reconnect");
    // second post on the same social, same day: no second email
    db.socials.set("s1", social());
    db.posts.set("p2", post({ id: "p2", videoId: "v1" }));
    await publishPost(deps, "p2", "run1");
    expect(sent.filter((e) => e.template === "reconnect_needed")).toHaveLength(1);
  });

  it("transient and rate_limit rethrow for retry and keep the post", async () => {
    for (const kind of ["transient", "rate_limit"]) {
      const { deps, db, adapter } = makeDeps();
      adapter.publishImpl = async () => { throw platformError(kind); };
      await expect(publishPost(deps, "p1", "run1")).rejects.toThrow();
      expect(db.posts.get("p1")!.status).toBe("publishing");
    }
  });

  it("invalid fails the post and emails", async () => {
    const { deps, db, adapter, sent } = makeDeps();
    adapter.publishImpl = async () => { throw platformError("invalid"); };
    expect((await publishPost(deps, "p1", "run1")).state).toBe("failed");
    expect(db.posts.get("p1")!.status).toBe("failed");
    expect(sent.map((e) => e.template)).toEqual(["post_failed"]);
  });

  it("kill switch all blocks and leaves post scheduled", async () => {
    const { deps, db, adapter } = makeDeps();
    db.kill = "all";
    expect(await publishPost(deps, "p1", "run1")).toEqual({ state: "skipped", reason: "kill_switch" });
    expect(db.posts.get("p1")!.status).toBe("scheduled");
    expect(adapter.calls).toHaveLength(0);
  });

  it("blocked account is refused", async () => {
    const { deps, db, adapter } = makeDeps();
    db.users.set("u1", { id: "u1", email: "e", blockedAt: 1 });
    expect((await publishPost(deps, "p1", "run1")).state).toBe("skipped");
    expect(adapter.calls).toHaveLength(0);
  });

  it("auth error flags the account and keeps the post for reconnect", async () => {
    const { deps, db, adapter, sent } = makeDeps();
    adapter.publishImpl = async () => { throw platformError("auth"); };
    expect((await publishPost(deps, "p1", "run1")).state).toBe("blocked_auth");
    expect(db.posts.get("p1")!.status).toBe("needs_reconnect");
    expect(db.socials.get("s1")!.status).toBe("needs_reconnect");
    expect(sent.map((e) => e.template)).toEqual(["reconnect_needed"]);
  });
});

describe("publish-post: one post, one publish", () => {
  it("a second run cannot take a post that is being published; a retry of the same run can", async () => {
    const { deps, db, adapter } = makeDeps();
    adapter.publishImpl = async () => { throw platformError("transient"); };
    await expect(publishPost(deps, "p1", "run1")).rejects.toThrow();
    expect((await publishPost(deps, "p1", "run2")).state).toBe("skipped");
    expect(adapter.calls).toHaveLength(1);
    adapter.publishImpl = async () => ({ platformPostId: "z", status: "processing" });
    expect((await publishPost(deps, "p1", "run1")).state).toBe("processing");
  });
  it("a post moved into the future or unscheduled after dispatch is not published", async () => {
    for (const p of [post({ slotAt: T0 + H }), post({ status: "draft" })]) {
      const { deps, db, adapter } = makeDeps();
      db.posts.set("p1", p);
      expect((await publishPost(deps, "p1", "run1")).state).toBe("skipped");
      expect(adapter.calls).toHaveLength(0);
    }
  });
  it("user retry asks the platform first and sends again only after a confirmed failure, with a new key", async () => {
    const live = makeDeps();
    live.db.posts.set("p1", post({ platformPostId: "Z1" }));
    live.adapter.statusImpl = async () => ({ status: "published" });
    expect((await publishPost(live.deps, "p1", "run1")).state).toBe("published");
    expect(live.adapter.calls).toHaveLength(0);

    const dead = makeDeps();
    dead.db.posts.set("p1", post({ platformPostId: "Z1" }));
    dead.adapter.statusImpl = async () => ({ status: "failed" });
    expect((await publishPost(dead.deps, "p1", "run1")).state).toBe("published");
    expect(dead.adapter.calls[0]!.idempotencyKey).toBe("bloxreel-post-p1-Z1");
  });
  it("no account: needs_reconnect and one mail, never silence", async () => {
    const { deps, db, sent } = makeDeps();
    db.posts.set("p1", post({ socialAccountId: null }));
    expect((await publishPost(deps, "p1", "run1")).state).toBe("blocked_auth");
    expect(db.posts.get("p1")!.status).toBe("needs_reconnect");
    expect(sent.map((e) => e.template)).toEqual(["reconnect_needed"]);
  });
  it("turns the approve screen's TikTok toggles into the platform flags", () => {
    expect(toPublishOpts({ privacy: "SELF_ONLY", comments: false, duet: true, stitch: false, commercial: { on: true, yourBrand: true, branded: false } }))
      .toEqual({ privacy: "SELF_ONLY", disableComment: true, disableDuet: false, disableStitch: true, brandContent: false, brandOrganic: true });
    expect(toPublishOpts({})).toEqual({});
  });
  it("spent retries fail only a post that was never handed over and is out of attempts", async () => {
    const { deps, db, sent } = makeDeps();
    await publishRetriesExhausted(deps, "p1", "x");
    expect(db.posts.get("p1")!.status).toBe("scheduled");
    db.posts.set("p1", post({ status: "publishing", platformPostId: "Z" }));
    await publishRetriesExhausted(deps, "p1", "x");
    expect(db.posts.get("p1")!.status).toBe("publishing");
    db.posts.set("p1", post({ status: "publishing", attempts: 3 }));
    await publishRetriesExhausted(deps, "p1", "x");
    expect(db.posts.get("p1")).toMatchObject({ status: "publishing", attempts: 3 });
    expect(sent).toHaveLength(0);
    await recoverPosts(deps);
    expect(db.posts.get("p1")!.status).toBe("scheduled");
    db.posts.set("p1", post({ status: "publishing", attempts: 9 }));
    await publishRetriesExhausted(deps, "p1", "x");
    expect(db.posts.get("p1")!.status).toBe("failed");
    expect(sent.map((e) => e.template)).toEqual(["post_failed"]);
  });
  it("posts stuck in publishing are settled or queued again, and given up in the end", async () => {
    const { deps, db, adapter } = makeDeps();
    adapter.statusImpl = async () => ({ status: "published" });
    db.posts.set("p1", post({ status: "publishing", platformPostId: "Z" }));
    db.posts.set("p2", post({ id: "p2", status: "publishing", attempts: 3 }));
    db.posts.set("p3", post({ id: "p3", status: "publishing", attempts: 9 }));
    await recoverPosts(deps);
    expect(["p1", "p2", "p3"].map((id) => db.posts.get(id)!.status)).toEqual(["published", "scheduled", "failed"]);
  });
});

describe("prepare for approval", () => {
  const ready = (o = {}) => video({ status: "ready", ...o });
  it("creates non-empty drafts and waits for approval; running it twice changes nothing", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", ready());
    expect(await prepareForApproval(deps, "v1")).toBe(true);
    await prepareForApproval(deps, "v1");
    expect(db.videos.get("v1")!.status).toBe("awaiting_approval");
    expect(db.drafts).toEqual([
      { platform: "youtube", title: "Pet Hatch!", caption: "The game is Pet Hatch! on Roblox.", hashtags: ["pethatch", "roblox", "robloxgames"] },
      { platform: "tiktok", title: null, caption: "The game is Pet Hatch! on Roblox.", hashtags: ["pethatch", "roblox", "robloxgames"] },
    ]);
  });
  it("the default copy uses the hook of an old version 1 recipe", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", ready({ recipe: { version: 1, hookText: "He needs 10 wins" } }));
    await prepareForApproval(deps, "v1");
    expect(db.drafts[1]!.caption).toBe("He needs 10 wins. The game is Pet Hatch! on Roblox.");
  });
  it("AI copy failing does not hold the video back", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", ready());
    deps.brain.writePostCopy = async () => { throw new Error("brain down"); };
    await prepareForApproval(deps, "v1");
    expect(db.videos.get("v1")!.status).toBe("awaiting_approval");
  });
  it("a free video stays locked until its owner paid", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", ready({ isTrial: true }));
    expect(await advanceReady(deps, "u1")).toBe(0);
    expect(db.videos.get("v1")!.status).toBe("ready");
    db.paid = true;
    expect(await advanceReady(deps, "u1")).toBe(1);
    expect(db.videos.get("v1")!.status).toBe("awaiting_approval");
  });
  it("autopilot takes the next free slot, tries again when it was just taken, and leaves the video when it cannot", async () => {
    const { deps, db } = makeDeps();
    db.posting = { ...db.posting, autopilot: true };
    db.slots = [Date.parse("2026-12-14T18:00:00Z")];
    db.videos.set("v1", ready());
    db.approveResults = ["slot_taken"];
    await prepareForApproval(deps, "v1");
    expect(db.approved).toEqual([Date.parse("2026-12-15T18:00:00Z")]);
    expect(db.videos.get("v1")!.status).toBe("approved");

    const b = makeDeps();
    b.db.posting = { ...b.db.posting, autopilot: true };
    b.db.videos.set("v1", ready());
    b.db.approveResults = ["tiktok_privacy"];
    await prepareForApproval(b.deps, "v1");
    expect(b.db.videos.get("v1")!.status).toBe("awaiting_approval");
  });
});

describe("dispatch-due-posts", () => {
  it("picks every due scheduled post, also one without an account", async () => {
    const { deps, db } = makeDeps();
    db.posts.set("late", post({ id: "late", slotAt: T0 + H }));
    db.posts.set("done", post({ id: "done", status: "published" }));
    db.posts.set("nosoc", post({ id: "nosoc", socialAccountId: null }));
    const items = await dueToDispatch(deps);
    expect(items.map((i) => i.postId)).toEqual(["p1", "nosoc"]);
  });
});

describe("pull-stats", () => {
  it("cadence: hourly ≤2d, 6h ≤7d, daily after", () => {
    expect(statsIntervalMs(1 * D)).toBe(6 * H);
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
      lastStatsAt: lastAgoH === null ? null : T0 - lastAgoH * H, stored: null, durationS: 20,
    });
    db.statsTargets = [mk("a", 1, 7), mk("b", 1, 2), mk("c", 3, 2), mk("d", 3, 7), mk("e", 10, 20), mk("f", 10, 25), mk("g", 1, null)];
    const r = await pullStats(deps);
    expect(db.metrics.map((m) => m.postId)).toEqual(["g", "f", "a", "d"]); // never read, then longest ago
    expect(r).toMatchObject({ fetched: 4, skipped: 3, failed: 0 });
  });
});

describe("pull-stats details", () => {
  it("keeps stored numbers the platform stopped sending, and reads YouTube's deep stats once a day", async () => {
    const { deps, db } = makeDeps();
    const yt = deps.platforms.youtube as FakeAdapter;
    const t = (lastAgoH: number) => ({
      post: post({ platform: "youtube", status: "published", platformPostId: "z", slotAt: T0 - 4 * D - 2 * H }),
      lastStatsAt: T0 - lastAgoH * H, stored: { views: 5, likes: 0, comments: 0, saves: 3 }, durationS: 20,
    });
    db.statsTargets = [t(7)];
    await pullStats(deps);
    expect(db.metrics[0]!.metrics).toMatchObject({ views: 10, saves: 3 });
    expect(yt.statsCtx).toEqual([{ accountId: "zacc1", durationS: 20, ageMs: 4 * D + 2 * H }]);
    db.statsTargets = [{ ...t(7), post: post({ platform: "youtube", status: "published", platformPostId: "z", slotAt: T0 - 4 * D - 8 * H }) }];
    await pullStats(deps);
    expect(yt.statsCtx[1]).toBeUndefined();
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

  it("passes and goes to the approve list", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", uploading());
    expect(await validateVideo(deps, "v1")).toEqual({ ok: true });
    expect(db.videos.get("v1")).toMatchObject({ status: "awaiting_approval", durationS: 30 });
    expect(await validateVideo(deps, "v1")).toEqual({ ok: true }); // a retried job does not fail or refund it
    expect(db.refunds).toEqual([]);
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

  it("a problem on our side is retried: no strike, nothing deleted", async () => {
    const { deps, db, deleted } = makeDeps();
    db.videos.set("v1", uploading());
    deps.storage.download = async () => { throw new Error("storage timeout"); };
    await expect(validateVideo(deps, "v1")).rejects.toThrow("storage timeout");
    expect([db.strikes, deleted.length, db.refunds.length]).toEqual([0, 0, 0]);
    expect(db.videos.get("v1")!.status).toBe("validating");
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

describe("render-trial of a paid new version", () => {
  it("renders only the clean video, replaces the waiting one and moves on", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", video({ isTrial: false, parentId: "v0", status: "validating", recipe: { shots: [{ clipId: "c1" }] } }));
    db.clips = [{ clipId: "c1", key: "k" }];
    const uploads: string[] = [], rendered: object[] = [];
    deps.storage.upload = async (_s, k) => { uploads.push(k); };
    deps.media.renderTrial = async (a) => { rendered.push(a); return { durationS: 20 }; };
    expect((await renderTrial(deps, "v1")).ok).toBe(true);
    expect(uploads).toEqual(["u/u1/v/v1/master.mp4"]);
    expect(rendered[0]).not.toHaveProperty("watermark");
    expect(db.finished).toEqual(["v1"]);
    expect(db.videos.get("v1")!.status).toBe("awaiting_approval");
  });
  it("a paid video without a parent is still not rendered here", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", video({ status: "validating" }));
    expect((await renderTrial(deps, "v1")).ok).toBe(false);
  });
});

describe("render-trial failures", () => {
  it("nothing to render: failed and refunded at once, not stuck in validating", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", video({ isTrial: true, status: "validating" }));
    expect(await renderTrial(deps, "v1")).toEqual({ ok: false, reason: "no clips" });
    expect(db.videos.get("v1")!.status).toBe("failed");
    expect(db.refunds).toEqual(["v1"]);
  });
  it("a broken render throws (Trigger retries), then the failure hook closes it with a refund", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", video({ isTrial: true, status: "validating" }));
    db.clips = [{ clipId: "c1", key: "k" }];
    deps.media.renderTrial = async () => { throw new Error("ffmpeg"); };
    await expect(renderTrial(deps, "v1")).rejects.toThrow("ffmpeg");
    await failVideo(deps, "v1", "render crashed");
    expect(db.videos.get("v1")!.status).toBe("failed");
    expect(db.refunds).toEqual(["v1"]);
  });
  it("a finished video is never failed by a late failure hook", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", video({ status: "awaiting_approval" }));
    await failVideo(deps, "v1", "late");
    expect(db.videos.get("v1")!.status).toBe("awaiting_approval");
    expect(db.refunds).toEqual([]);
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

  it("its own stop ends the next UTC day, a person's does not", async () => {
    const { deps, db } = makeDeps();
    db.spend = 101;
    await spendWatch(deps);
    db.spend = 0;
    await spendWatch(deps);
    expect(db.kill).toBe("batches"); // same day
    deps.now = () => T0 + D;
    await spendWatch(deps);
    expect(db.kill).toBe("none");
    await db.setKillSwitch("batches", "admin a1");
    deps.now = () => T0 + 2 * D;
    await spendWatch(deps);
    expect(db.kill).toBe("batches");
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
    db.oldClips = [{ momentId: "m1", key: "clip/1", voiceDir: "u/u1/v/v1/voice/" }, { momentId: "m2", key: "clip/2", voiceDir: "u/u1/v/v1/voice/" }];
    db.oldPreviews = [{ videoId: "v1", keys: ["prev/1", "master/1"], gone: true }];
    db.softDeleted = ["uX"];
    db.deadMasters = [{ videoId: "v1", keys: ["master/1"] }];
    db.trash = [{ id: 1, prefix: "u/u1/gone/" }];
    const r = await lifecycle(deps);
    expect(r).toEqual({ clips: 2, previews: 1, masters: 1, folders: 1, users: 1 });
    expect(deleted).toEqual(["clip/1", "u/u1/v/v1/frames.json", "clip/2", "prev/1", "master/1", "master/1"]);
    expect(db.trash).toEqual([]);
    expect(db.deletedMoments).toEqual(["m1", "m2"]);
    expect(db.videos.get("v1")!.previewKey).toBeNull();
    expect(deletedPrefixes).toEqual(["u/u1/v/v1/voice/", "u/u1/gone/", "u/uX/"]); // two clips of one video: its voice goes once
    expect(db.hardDeleted).toEqual(["uX"]);
  });

  it("a deleted account stays until its subscription is cancelled; a good video clears upload strikes", async () => {
    const { deps, db, sent } = makeDeps();
    db.softDeleted = ["uX"];
    db.deletedSubs = [{ userId: "uX", subId: "sub" }];
    deps.cancelSubscription = async () => { throw new Error("paddle down"); };
    await lifecycle(deps);
    expect(db.hardDeleted).toEqual([]);
    expect(sent).toMatchObject([{ template: "cancel_failed", to: "ops@x.io", data: { count: 1 } }]);
    deps.cancelSubscription = async () => {};
    await lifecycle(deps);
    expect(db.hardDeleted).toEqual(["uX"]);
    expect(db.deletedSubs).toEqual([]);
    db.strikes = 2;
    db.videos.set("v1", video({ status: "validating" }));
    expect((await validateVideo(deps, "v1")).ok).toBe(true);
    expect(db.strikes).toBe(0);
  });

  it("retries a deleted user's Zernio profile until it is gone", async () => {
    const { deps, db } = makeDeps();
    db.leftover = [{ userId: "a", profileId: "busy" }, { userId: "b", profileId: "ok" }];
    deps.deleteSocialProfile = async (id) => { if (id === "busy") throw new Error("409"); };
    await lifecycle(deps);
    expect(db.leftover.map((p) => p.userId)).toEqual(["a"]);
  });

  it("a file that cannot be deleted keeps its row and does not stop the rest", async () => {
    const { deps, db } = makeDeps();
    db.oldClips = [{ momentId: "m1", key: "bad", voiceDir: "u/u1/v/v1/voice/" }, { momentId: "m2", key: "good", voiceDir: "u/u1/v/v1/voice/" }];
    deps.storage.deleteObject = async (k) => { if (k === "bad") throw new Error("503"); };
    expect((await lifecycle(deps)).clips).toBe(1);
    expect(db.deletedMoments).toEqual(["m2"]);
  });

  it("stuck videos fail and refund; the refund cap counts only while it was the PC's turn", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", video({ status: "validating" }));
    db.videos.set("v2", video({ id: "v2", status: "uploading" }));
    db.videos.set("v3", video({ id: "v3", status: "approved" })); // moved on since it was listed
    db.stuck = [video({ status: "validating" }), video({ id: "v2", status: "uploading" }), video({ id: "v3", status: "uploading" })];
    expect(await cleanupFailed(deps)).toBe(2);
    expect(db.closes).toEqual([{ id: "v1", cap: null }, { id: "v2", cap: 5 }]);
    expect(db.videos.get("v1")!.status).toBe("failed");
    expect(db.refunds).toEqual(["v1", "v2"]);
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
