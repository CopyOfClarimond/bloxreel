import type { Deps } from "../deps";
import { DAY } from "./common";

export async function lifecycle(d: Deps): Promise<{ clips: number; previews: number; users: number }> {
  const now = d.now();
  const out = { clips: 0, previews: 0, users: 0 };

  const clips = await d.db.listOldRawClips(now - 7 * DAY);
  for (const c of clips) await d.storage.deleteObject(c.key);
  if (clips.length) await d.db.deleteMoments(clips.map((c) => c.momentId));
  out.clips = clips.length;

  for (const p of await d.db.listOldTrialPreviews(now - 30 * DAY)) {
    await d.storage.deleteObject(p.key);
    await d.db.markVideo(p.videoId, { previewKey: null });
    out.previews++;
  }

  for (const id of await d.db.listSoftDeletedUsers(now - 30 * DAY)) {
    try {
      await d.storage.deletePrefix(`u/${id}/`);
      await d.db.hardDeleteUser(id);
      await d.db.audit(null, "account_hard_deleted", { userId: id });
      out.users++;
    } catch (e) {
      d.logger.error("hard delete failed", { userId: id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

export async function cleanupFailed(d: Deps): Promise<number> {
  const now = d.now();
  // BACKEND §7: reserved/recording get 3 h (a 14-video batch records for a while); processing states 2 h.
  const stuck = await d.db.listStuckVideos({ processingBefore: now - 2 * 3_600_000, recordingBefore: now - 3 * 3_600_000 });
  for (const v of stuck) {
    await d.db.markVideo(v.id, { status: "failed", error: "stuck: timed out" });
    await d.db.refundVideo(v.id, "stuck");
  }
  return stuck.length;
}
