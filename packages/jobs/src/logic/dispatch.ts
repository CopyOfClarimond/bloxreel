import type { Deps } from "../deps";

export interface DispatchItem {
  postId: string;
  /** One account posts one video at a time. */
  queueKey: string;
  attempts: number;
}

/** Posts without an account are sent too: publishPost marks them and tells the user, instead of nothing ever happening. */
export async function dueToDispatch(d: Deps, limit = 200): Promise<DispatchItem[]> {
  const posts = await d.db.getDuePosts(d.now(), limit);
  return posts
    .filter((p) => p.status === "scheduled" && p.slotAt !== null && p.slotAt <= d.now())
    .map((p) => ({ postId: p.id, queueKey: p.socialAccountId ?? p.id, attempts: p.attempts }));
}
