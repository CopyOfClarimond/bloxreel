import type { Deps } from "../deps";
import { markNeedsReconnect, platformErrorKind, sendOnce } from "./common";
import { getFreshTokens } from "./tokens";

export const STATUS_MAX_CHECKS = 30; // 1 min apart = 30 min

export type StatusOutcome = { state: "done" | "processing" | "failed" | "skipped"; reason?: string };

export async function checkPostStatus(d: Deps, postId: string, check: number): Promise<StatusOutcome> {
  const post = await d.db.getPost(postId);
  if (!post || post.status !== "publishing" || !post.platformPostId) return { state: "skipped" };
  const social = post.socialAccountId ? await d.db.getSocial(post.socialAccountId) : null;
  const adapter = d.platforms[post.platform];
  if (!social || social.status !== "active" || !adapter.checkStatus) return { state: "skipped" };

  const fail = async (reason: string): Promise<StatusOutcome> => {
    await d.db.markPost(post.id, { status: "failed", lastError: reason.slice(0, 500) });
    const user = await d.db.getUser(post.userId);
    if (user) await sendOnce(d, user.id, user.email, "post_failed", post.id, { platform: post.platform, title: post.title, error: reason });
    return { state: "failed", reason };
  };

  try {
    const tokens = await getFreshTokens(d, social);
    const r = await adapter.checkStatus(tokens, post.platformPostId);
    if (r.status === "published") {
      await d.db.markPost(post.id, { status: "published", platformPostId: r.platformPostId ?? post.platformPostId });
      await d.db.markVideo(post.videoId, { status: "posted" });
      return { state: "done" };
    }
    if (r.status === "failed") return fail(r.reason ?? "platform rejected the video");
    if (check >= STATUS_MAX_CHECKS) return fail("timed out waiting for the platform");
    return { state: "processing" };
  } catch (e) {
    if (platformErrorKind(e) === "auth") {
      await markNeedsReconnect(d, social);
      return { state: "skipped", reason: "auth" };
    }
    if (check >= STATUS_MAX_CHECKS) return fail("timed out waiting for the platform");
    throw e;
  }
}
