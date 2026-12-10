import type { Deps } from "../deps";

export interface DispatchItem {
  postId: string;
  socialAccountId: string;
  attempts: number;
}

/** attempts is in the idempotency key so a post re-queued after reconnect is not deduped against its old run. */
export async function dueToDispatch(d: Deps, limit = 200): Promise<DispatchItem[]> {
  const posts = await d.db.getDuePosts(d.now(), limit);
  return posts
    .filter((p) => p.status === "scheduled" && p.socialAccountId && p.slotAt !== null && p.slotAt <= d.now())
    .map((p) => ({ postId: p.id, socialAccountId: p.socialAccountId!, attempts: p.attempts }));
}
