import type { Deps } from "../deps";
import { markNeedsReconnect, platformErrorKind } from "./common";
import { cancelAtPlatform, failPost, tellUser } from "./publish";

export const STATUS_MAX_CHECKS = 30; // 1 min apart = 30 min

export type StatusOutcome = { state: "done" | "processing" | "failed" | "skipped"; reason?: string };

export async function checkPostStatus(d: Deps, postId: string, check: number): Promise<StatusOutcome> {
  const post = await d.db.getPost(postId);
  if (post?.status === "failed") await tellUser(d, post); // the retry of a run that died before its mail
  if (!d.config.postingEnabled || !post || post.status !== "publishing" || !post.platformPostId) return { state: "skipped" };
  const social = post.socialAccountId ? await d.db.getSocial(post.socialAccountId) : null;
  const adapter = d.platforms[post.platform];

  const fail = async (reason: string): Promise<StatusOutcome> => {
    await failPost(d, post, reason);
    return { state: "failed", reason };
  };

  try {
    const r = await adapter.checkStatus(post.platformPostId);
    if (r.status === "published") {
      await d.db.markPost(post.id, { status: "published" });
      await d.db.markVideo(post.videoId, { status: "posted" });
      return { state: "done" };
    }
    if (r.status === "failed") return fail(r.reason ?? "platform rejected the video");
    if (check >= STATUS_MAX_CHECKS && (await cancelAtPlatform(d, post, post.platformPostId))) return fail("timed out waiting for the platform");
    return { state: "processing" };
  } catch (e) {
    if (platformErrorKind(e) === "auth" && social) await markNeedsReconnect(d, social);
    // Gone at Zernio: it can be given up. Anything else: we do not know, so it stays and is asked again.
    if (check >= STATUS_MAX_CHECKS && platformErrorKind(e) === "invalid") return fail("timed out waiting for the platform");
    throw e;
  }
}
