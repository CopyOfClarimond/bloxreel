import { LIMITS } from "@bloxreel/shared";
import type { Deps } from "../deps";
import { DAY, HOUR, MIN } from "./common";

export async function lifecycle(d: Deps): Promise<{ clips: number; previews: number; masters: number; folders: number; users: number }> {
  const now = d.now();
  const out = { clips: 0, previews: 0, masters: 0, folders: 0, users: 0 };
  // One file that cannot be deleted must not stop the cleanup of all the others.
  const tryEach = async <T>(items: T[], what: string, fn: (x: T) => Promise<void>): Promise<T[]> => {
    const done: T[] = [];
    for (const x of items) {
      try {
        await fn(x);
        done.push(x);
      } catch (e) {
        d.logger.error(`lifecycle: ${what} failed`, { error: e instanceof Error ? e.message : String(e) });
      }
    }
    return done;
  };

  const voices = new Set<string>();
  const clips = await tryEach(await d.db.listOldRawClips(now - 7 * DAY), "raw clip", async (c) => {
    await d.storage.deleteObject(c.key);
    if (!voices.has(c.voiceDir)) {
      await d.storage.deletePrefix(c.voiceDir);
      await d.storage.deleteObject(c.voiceDir.replace(/voice\/$/, "frames.json")); // the stills kept for new versions go with the clips
    }
    voices.add(c.voiceDir);
  });
  if (clips.length) await d.db.deleteMoments(clips.map((c) => c.momentId));
  out.clips = clips.length;

  out.previews = (await tryEach(await d.db.listOldTrialPreviews(now - 7 * DAY), "preview", async (p) => {
    for (const key of p.keys) await d.storage.deleteObject(key);
    await d.db.markVideo(p.videoId, { previewKey: null, ...(p.gone && { masterKey: null, bytes: null }) });
  })).length;

  // BACKEND 8: posted masters go 30 days after posting. They count toward the storage quota, so keeping them would block uploads one day.
  out.masters = (await tryEach(await d.db.listDeadMasters({ closedBefore: now - DAY, postedBefore: now - 30 * DAY, heldBefore: now - 60 * DAY }), "master", async (m) => {
    for (const key of m.keys) await d.storage.deleteObject(key);
    await d.db.markVideo(m.videoId, { masterKey: null, previewKey: null, bytes: null });
  })).length;

  await tryEach([now - 30 * DAY], "old YouTube numbers", async (before) => d.db.forgetOldYoutubeStats(before));

  // A day of grace: the platform may still be fetching the file of a removed video.
  out.folders = (await tryEach(await d.db.listTrash(now - DAY), "folder", async (t) => {
    await d.storage.deletePrefix(t.prefix);
    await d.db.deleteTrash(t.id);
  })).length;

  // Account deletion often finds Zernio still removing the social accounts (409): finish it here.
  if (d.config.postingEnabled) {
    await tryEach(await d.db.listLeftoverProfiles(), "social profile", async (p) => {
      await d.deleteSocialProfile(p.profileId);
      await d.db.clearProfile(p.userId);
    });
  }

  // A deleted account must not be charged: a cancel that failed at deletion is tried again, and the account stays until it worked.
  const charged = new Set<string>();
  await tryEach(await d.db.listDeletedSubs(), "subscription cancel", async (s) => {
    try {
      await d.cancelSubscription(s.subId);
      await d.db.markSubCanceled(s.subId);
    } catch (e) {
      charged.add(s.userId);
      throw e;
    }
  });
  if (charged.size) for (const to of d.config.opsEmails) {
    await d.sendEmail("cancel_failed", to, { count: charged.size }).catch((e) => d.logger.error("lifecycle: ops mail failed", { error: e instanceof Error ? e.message : String(e) }));
  }

  for (const id of await d.db.listSoftDeletedUsers(now - 30 * DAY)) {
    if (charged.has(id)) continue;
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
  // With a recipe the PC is rendering (or asleep halfway): a day, or the finished video could no longer be uploaded.
  const stuck = await d.db.listStuckVideos({ processingBefore: now - 2 * HOUR, recordingBefore: now - 3 * HOUR, editingBefore: now - DAY, versionBefore: now - 10 * MIN });
  let closed = 0;
  for (const v of stuck) {
    // Capped only while it was the PC's turn: never finishing must not be a way around the refund limit. From = the status we saw.
    const r = await d.db.closeVideo(v.id, [v.status], "stuck: timed out", v.status === "validating" ? null : LIMITS.refundsAfterRecipePerDay);
    if (r === "ok" || r === "capped") closed++;
  }
  return closed;
}
