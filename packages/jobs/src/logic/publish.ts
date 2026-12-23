import type { PublishOpts } from "@bloxreel/platforms";
import type { Deps, PostRow } from "../deps";
import { MIN, dayKey, markNeedsReconnect, platformErrorKind, sendOnce } from "./common";
import { STATUS_MAX_CHECKS, checkPostStatus } from "./status";

export type PublishOutcome =
  | { state: "skipped"; reason: string }
  | { state: "published"; platformPostId: string }
  | { state: "processing"; platformPostId: string }
  | { state: "blocked_auth" }
  | { state: "failed"; error: string };

// Zernio fetches the file when the post goes out, which can be minutes later.
const VIDEO_URL_TTL_S = 24 * 3600;

export async function failPost(d: Deps, post: PostRow, error: string): Promise<void> {
  await d.db.markPost(post.id, { status: "failed", lastError: error.slice(0, 500) });
  const user = await d.db.getUser(post.userId);
  // slotAt in the ref: a post the user tried again (new slot) and that fails again is news.
  if (user) await sendOnce(d, user.id, user.email, "post_failed", `${post.id}:${post.slotAt}`, { platform: post.platform, title: post.title, error });
}

/** The approve screen stores its toggles ({ comments, duet, stitch, commercial }); the platform adapter wants the opposite flags. */
export function toPublishOpts(raw: unknown): PublishOpts {
  const o = (raw ?? {}) as { privacy?: string; comments?: boolean; duet?: boolean; stitch?: boolean; commercial?: { on?: boolean; yourBrand?: boolean; branded?: boolean } };
  if (o.comments === undefined) return o as PublishOpts;
  const c = o.commercial;
  return {
    privacy: o.privacy, disableComment: !o.comments, disableDuet: !o.duet, disableStitch: !o.stitch,
    brandContent: !!(c?.on && c.branded), brandOrganic: !!(c?.on && c.yourBrand),
  };
}

export async function publishPost(d: Deps, postId: string, runId: string): Promise<PublishOutcome> {
  if (!(await d.db.getPost(postId))) return { state: "skipped", reason: "missing" };
  if (!d.config.postingEnabled) return { state: "skipped", reason: "posting_not_configured" };

  // Post stays 'scheduled': the 5-minute dispatcher retries once the switch is off.
  if ((await d.db.getKillSwitch()) === "all") return { state: "skipped", reason: "kill_switch" };

  // From here the post is ours: a second run, an unschedule or a moved slot can no longer get in between.
  if (!(await d.db.claimPost(postId, runId))) return { state: "skipped", reason: "not due or already running" };
  const post = (await d.db.getPost(postId))!;

  const user = await d.db.getUser(post.userId);
  if (!user || user.blockedAt) {
    await d.db.markPost(post.id, { status: "failed", lastError: "account blocked" });
    return { state: "skipped", reason: "blocked" };
  }

  const social = post.socialAccountId ? await d.db.getSocial(post.socialAccountId) : null;
  if (!social || social.status !== "active") {
    await d.db.markPost(post.id, { status: "needs_reconnect", lastError: "social account not connected" });
    if (social) await markNeedsReconnect(d, social);
    else await sendOnce(d, user.id, user.email, "reconnect_needed", `${post.platform}:${dayKey(d.now())}`, { platform: post.platform, handle: null });
    return { state: "blocked_auth" };
  }

  const video = await d.db.getVideo(post.videoId);
  if (!video?.masterKey) {
    await failPost(d, post, "video has no master file");
    return { state: "failed", error: "no master" };
  }

  try {
    let retryOf = "";
    if (post.platformPostId) {
      // Sent before (lost response, or "post now" after a failure). Only a confirmed failure may be sent again.
      const id = post.platformPostId;
      const s = await d.platforms[post.platform].checkStatus(id).catch((e: unknown) => {
        if (platformErrorKind(e) === "invalid") return { status: "failed" as const };
        throw e;
      });
      if (s.status === "published") {
        await d.db.markPost(post.id, { status: "published" });
        await d.db.markVideo(video.id, { status: "posted" });
        return { state: "published", platformPostId: id };
      }
      if (s.status === "processing") return { state: "processing", platformPostId: id };
      retryOf = `-${id}`;
    }
    const head = await d.storage.headObject(video.masterKey);
    if (!head) throw Object.assign(new Error("master missing in storage"), { name: "PlatformError", kind: "invalid" });
    const key = video.masterKey;
    const res = await d.platforms[post.platform].publish({
      accountId: social.zernioAccountId,
      videoUrl: await d.storage.signedGetUrl(key, VIDEO_URL_TTL_S),
      meta: {
        title: post.title || (post.caption ?? "").slice(0, 100), // YouTube refuses an empty title
        description: post.caption ?? undefined,
        tags: post.hashtags,
        isAi: video.hasAi || !!(video.recipe as { spoken?: unknown } | null)?.spoken, // a made voice is AI content too
      },
      opts: toPublishOpts(post.platformOpts),
      // Same key on every retry of this post, so a lost response never double-posts. A new key only after a confirmed failure.
      idempotencyKey: `bloxreel-post-${post.id}${retryOf}`,
    });
    await d.db.markPost(post.id, {
      platformPostId: res.platformPostId,
      status: res.status === "published" ? "published" : "publishing",
    });
    if (res.status === "published") {
      await d.db.markVideo(video.id, { status: "posted" });
      return { state: "published", platformPostId: res.platformPostId };
    }
    return { state: "processing", platformPostId: res.platformPostId };
  } catch (e) {
    const kind = platformErrorKind(e);
    const msg = e instanceof Error ? e.message : String(e);
    if (kind === "auth") {
      await d.db.markPost(post.id, { status: "needs_reconnect", lastError: msg.slice(0, 500) });
      await markNeedsReconnect(d, social);
      return { state: "blocked_auth" };
    }
    if (kind === "invalid") {
      await failPost(d, post, msg);
      return { state: "failed", error: msg };
    }
    // rate_limit / quota / transient / unknown: keep the post, let Trigger retry.
    await d.db.markPost(post.id, { lastError: msg.slice(0, 500) });
    throw e;
  }
}

const MAX_ATTEMPTS = 9; // 3 runs of 3 tries

/** Trigger onFailure: one run's retries are spent. Below MAX_ATTEMPTS recoverPosts queues it again (a platform outage must not kill the post); after that mark failed and tell the user. */
export async function publishRetriesExhausted(d: Deps, postId: string, error: string): Promise<void> {
  const post = await d.db.getPost(postId);
  // Already handed to the platform: recoverPosts asks for the real result. Still 'scheduled': never tried, the dispatcher sends it again.
  if (post?.status === "publishing" && !post.platformPostId && post.attempts >= MAX_ATTEMPTS) await failPost(d, post, error);
}

/** Hourly: posts whose run or status check died would stay in 'publishing' forever. */
export async function recoverPosts(d: Deps): Promise<number> {
  if (!d.config.postingEnabled) return 0;
  const stuck = await d.db.listStuckPosts(d.now() - 45 * MIN);
  for (const p of stuck) {
    try {
      if (p.platformPostId) await checkPostStatus(d, p.id, STATUS_MAX_CHECKS);
      else if (p.attempts >= MAX_ATTEMPTS) await failPost(d, p, p.lastError ?? "Posting did not finish");
      else await d.db.markPost(p.id, { status: "scheduled" });
    } catch (e) {
      d.logger.warn("recover post failed", { postId: p.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return stuck.length;
}
