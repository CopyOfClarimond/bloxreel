import { LIMITS } from "@bloxreel/shared";
import { describe, expect, it } from "vitest";
import { makeDb } from "../src/deps.real";
import { advanceReady } from "../src/logic/approve";
import { cleanupFailed, lifecycle } from "../src/logic/lifecycle";
import { publishPost, publishRetriesExhausted, recoverPosts, tellMissed } from "../src/logic/publish";
import { STATUS_MAX_CHECKS, checkPostStatus } from "../src/logic/status";
import { validateVideo } from "../src/logic/validate";
import { T0, makeDeps, platformError, post, video } from "./fakes";

const MIN = 60_000, DAY = 86_400_000;
const no = async () => { throw new Error("mail down"); };

describe("free versions unlock", () => {
  it("leaves an older version alone when a newer one is there", async () => {
    const { deps, db } = makeDeps();
    db.paid = true;
    db.videos.set("v1", video({ status: "ready", isTrial: true }));
    db.videos.set("v2", video({ id: "v2", status: "ready", isTrial: true, parentId: "v1" }));
    db.older.add("v1");
    expect(await advanceReady(deps)).toBe(1);
    expect(db.videos.get("v1")!.status).toBe("ready");
    expect(db.videos.get("v2")!.status).toBe("awaiting_approval");
  });
});

describe("uploads that cannot be read", () => {
  it("count as a strike and under the refund limit", async () => {
    const { deps, db } = makeDeps();
    db.videos.set("v1", video({ status: "uploading" }));
    deps.media.validate = async () => ({ ok: false, problems: ["the video cannot be read"], durationS: 0 });
    expect((await validateVideo(deps, "v1")).ok).toBe(false);
    expect(db.strikes).toBe(1);
    expect(db.closes).toEqual([{ id: "v1", cap: LIMITS.refundsAfterRecipePerDay }]);
  });
});

describe("daily and hourly sweeps", () => {
  it("asks for versions without a plan after 10 minutes, and removes old YouTube numbers", async () => {
    const { deps, db } = makeDeps();
    await cleanupFailed(deps);
    expect(db.stuckAsked!.versionBefore).toBe(T0 - 10 * MIN);
    await lifecycle(deps);
    expect(db.youtubeForgotten).toEqual([T0 - 30 * DAY]);
  });
});

describe("the mail about a post", () => {
  it("is sent by the retry of the run that could not send it", async () => {
    const { deps, db, adapter, sent } = makeDeps();
    adapter.publishImpl = async () => { throw platformError("invalid"); };
    const send = deps.sendEmail;
    deps.sendEmail = no;
    await expect(publishPost(deps, "p1", "r1")).rejects.toThrow("mail down");
    expect(db.posts.get("p1")!.status).toBe("failed");
    deps.sendEmail = send;
    await publishPost(deps, "p1", "r1");
    expect(sent.map((e) => e.template)).toEqual(["post_failed"]);
  });
  it("is made up for by the hourly job, once", async () => {
    const { deps, db, sent } = makeDeps();
    db.posts.set("p1", post({ status: "failed", lastError: "x" }));
    db.posts.set("p2", post({ id: "p2", status: "needs_reconnect" }));
    db.posts.set("p3", post({ id: "p3", status: "needs_reconnect", lastError: "social account disconnected" }));
    await tellMissed(deps);
    await tellMissed(deps);
    expect(sent.map((e) => e.template)).toEqual(["post_failed", "reconnect_needed"]);
  });
});

describe("posts without an answer", () => {
  const sentBefore = (o = {}) => post({ status: "scheduled", attempts: 1, ...o });
  it("asks before sending again, and takes what the platform has", async () => {
    for (const status of ["published", "processing"] as const) {
      const { deps, db, adapter } = makeDeps();
      db.posts.set("p1", sentBefore());
      adapter.findImpl = async () => ({ platformPostId: "z9", status });
      expect((await publishPost(deps, "p1", "r1")).state).toBe(status);
      expect(adapter.found).toEqual(["bloxreel-post-p1"]);
      expect(adapter.calls).toHaveLength(0);
      expect(db.posts.get("p1")!.platformPostId).toBe("z9");
    }
  });
  it("never sends again when it cannot ask", async () => {
    const { deps, db, adapter } = makeDeps();
    db.posts.set("p1", sentBefore());
    adapter.findImpl = async () => { throw platformError("invalid"); };
    await expect(publishPost(deps, "p1", "r1")).rejects.toThrow(/could not ask/);
    expect(adapter.calls).toHaveLength(0);
    expect(db.posts.get("p1")!.status).toBe("publishing");
  });
  it("out of tries: published is published, a held one is cancelled first", async () => {
    const lost = () => post({ status: "publishing", attempts: 9 });
    const a = makeDeps();
    a.db.posts.set("p1", lost());
    a.adapter.findImpl = async () => ({ platformPostId: "z9", status: "published" });
    await publishRetriesExhausted(a.deps, "p1", "timeout");
    expect(a.db.posts.get("p1")!.status).toBe("published");
    const b = makeDeps();
    b.db.posts.set("p1", lost());
    b.adapter.findImpl = async () => ({ platformPostId: "z9", status: "processing" });
    await recoverPosts(b.deps);
    expect(b.adapter.cancelled).toEqual(["z9"]);
    expect(b.db.posts.get("p1")!.status).toBe("failed");
    const c = makeDeps();
    c.db.posts.set("p1", lost());
    c.adapter.findImpl = b.adapter.findImpl;
    c.adapter.cancelImpl = async () => { throw platformError("transient"); };
    await recoverPosts(c.deps);
    expect(c.db.posts.get("p1")).toMatchObject({ status: "publishing", platformPostId: "z9" });
    expect(c.sent).toEqual([]);
  });
  it("a status timeout fails only what could be cancelled", async () => {
    const run = async (cancel: boolean) => {
      const x = makeDeps();
      x.db.posts.set("p1", post({ status: "publishing", platformPostId: "z1" }));
      if (!cancel) x.adapter.cancelImpl = async () => { throw platformError("transient"); };
      const r = await checkPostStatus(x.deps, "p1", STATUS_MAX_CHECKS);
      return [r.state, x.db.posts.get("p1")!.status];
    };
    expect(await run(true)).toEqual(["failed", "failed"]);
    expect(await run(false)).toEqual(["processing", "publishing"]);
  });
});

describe("the real queries", () => {
  /** A Supabase client that answers every query with `rows` and remembers what was asked. */
  const fake = (rows: object[]) => {
    const asked: string[] = [];
    const q: unknown = new Proxy({}, {
      get: (_, k) => (k === "then" ? (done: (r: object) => unknown) => done({ data: rows, error: null }) : (...a: unknown[]) => (asked.push(`${String(k)} ${a.join(" ")}`), q)),
    });
    return { db: makeDb({ from: () => q, rpc: () => q } as never), asked };
  };
  it("skip blocked and deleted users", async () => {
    const { db, asked } = fake([]);
    await db.listReadyVideos({});
    expect(asked).toContain("is profiles.blocked_at ");
    expect(asked).toContain("is profiles.deleted_at ");
  });
  it("look for a version without a plan", async () => {
    const { db, asked } = fake([]);
    await db.listStuckVideos({ processingBefore: 0, recordingBefore: 0, editingBefore: 0, versionBefore: 0 });
    expect(asked).toContain("not parent_id is ");
  });
  it("keep a posted file 60 days while a post of it failed", async () => {
    const row = { id: "v", master_key: "m", preview_key: null, updated_at: new Date(T0 - 40 * DAY).toISOString(), posts: [{ status: "failed" }] };
    const keys = (rows: object[], heldBefore: number) => fake(rows).db.listDeadMasters({ closedBefore: T0, postedBefore: T0 - 30 * DAY, heldBefore });
    expect((await keys([row], T0 - 60 * DAY)).length).toBe(1); // the fake answers the "closed" query with it too
    expect((await keys([row], T0 - 30 * DAY)).length).toBe(2);
  });
});
