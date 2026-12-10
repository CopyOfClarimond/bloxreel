import type { PublishInput } from "@bloxreel/platforms";
import type { Deps, PostRow } from "../deps";
import { markNeedsReconnect, platformErrorKind, sendOnce } from "./common";
import { getFreshTokens } from "./tokens";

export type PublishOutcome =
  | { state: "skipped"; reason: string }
  | { state: "published"; platformPostId: string }
  | { state: "processing"; platformPostId: string }
  | { state: "blocked_auth" }
  | { state: "failed"; error: string };

const RUNNABLE = new Set(["scheduled", "publishing", "needs_reconnect"]);
const IG_URL_TTL_S = 3600;

async function failPost(d: Deps, post: PostRow, error: string): Promise<void> {
  await d.db.markPost(post.id, { status: "failed", lastError: error.slice(0, 500) });
  const user = await d.db.getUser(post.userId);
  if (user) await sendOnce(d, user.id, user.email, "post_failed", post.id, { platform: post.platform, title: post.title, error });
}

export async function publishPost(d: Deps, postId: string): Promise<PublishOutcome> {
  const post = await d.db.getPost(postId);
  if (!post) return { state: "skipped", reason: "missing" };
  if (!RUNNABLE.has(post.status)) return { state: "skipped", reason: `status ${post.status}` };

  // Post stays 'scheduled': the 5-minute dispatcher retries once the switch is off.
  if ((await d.db.getKillSwitch()) === "all") return { state: "skipped", reason: "kill_switch" };

  const user = await d.db.getUser(post.userId);
  if (!user || user.blockedAt) {
    await d.db.markPost(post.id, { status: "failed", lastError: "account blocked" });
    return { state: "skipped", reason: "blocked" };
  }

  const social = post.socialAccountId ? await d.db.getSocial(post.socialAccountId) : null;
  if (!social || social.status !== "active") {
    await d.db.markPost(post.id, { status: "needs_reconnect", lastError: "social account not connected" });
    return { state: "blocked_auth" };
  }

  const video = await d.db.getVideo(post.videoId);
  if (!video?.masterKey) {
    await failPost(d, post, "video has no master file");
    return { state: "failed", error: "no master" };
  }

  await d.db.markPost(post.id, { status: "publishing", attempts: post.attempts + 1, lastError: null });

  try {
    const tokens = await getFreshTokens(d, social);
    const head = await d.storage.headObject(video.masterKey);
    if (!head) throw Object.assign(new Error("master missing in storage"), { name: "PlatformError", kind: "invalid" });
    const key = video.masterKey;
    const input: PublishInput = {
      tokens,
      video: {
        sizeBytes: head.size,
        durationS: video.durationS ?? 0,
        read: (s, e) => d.storage.read(key, s, e),
        url: post.platform === "instagram" ? await d.storage.signedGetUrl(key, IG_URL_TTL_S) : undefined,
      },
      meta: {
        title: post.title ?? "",
        description: post.caption ?? undefined,
        tags: post.hashtags,
        isAi: video.hasAi,
      },
      opts: post.platformOpts,
    };
    const res = await d.platforms[post.platform].publish(input);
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

/** Trigger onFailure: retries are spent. Never lose the post: mark failed and tell the user. */
export async function publishRetriesExhausted(d: Deps, postId: string, error: string): Promise<void> {
  const post = await d.db.getPost(postId);
  if (post && (post.status === "publishing" || post.status === "scheduled")) await failPost(d, post, error);
}
