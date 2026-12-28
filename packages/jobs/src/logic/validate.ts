import { LIMITS } from "@bloxreel/shared";
import type { Deps } from "../deps";
import { prepareForApproval } from "./approve";
import { failVideo } from "./common";

const MAX_STRIKES = 3;
const accountCode = (userId: string) => userId.replace(/-/g, "").slice(0, 8).toUpperCase();

export type ValidateOutcome = { ok: true } | { ok: false; reason: string };

async function reject(d: Deps, userId: string, videoId: string, key: string | null, reason: string): Promise<ValidateOutcome> {
  if (key) await d.storage.deleteObject(key);
  await failVideo(d, videoId, reason, LIMITS.refundsAfterRecipePerDay);
  const strikes = await d.db.addUploadStrike(userId);
  await d.db.audit(userId, "upload_rejected", { videoId, reason, strikes });
  if (strikes >= MAX_STRIKES) d.logger.warn("user hit upload strike limit", { userId, strikes });
  return { ok: false, reason };
}

/** startIntro: true = an intro is being made and that job moves the video on. */
export async function validateVideo(d: Deps, videoId: string, startIntro?: (videoId: string) => Promise<boolean>): Promise<ValidateOutcome> {
  const v = await d.db.getVideo(videoId);
  if (v && !v.isTrial && ["ready", "awaiting_approval"].includes(v.status)) {
    await prepareForApproval(d, v.id); // retry after the checks already passed
    return { ok: true };
  }
  if (!v || !["uploading", "validating"].includes(v.status)) return { ok: false, reason: "not validating" };
  if (!v.masterKey) return reject(d, v.userId, v.id, null, "no master key");
  if (!(await d.db.markVideo(v.id, { status: "validating" }, ["uploading", "validating"]))) return { ok: false, reason: "not validating" };

  const head = await d.storage.headObject(v.masterKey);
  if (!head) return reject(d, v.userId, v.id, null, "uploaded object missing");
  if (head.size > d.config.maxUploadBytes) return reject(d, v.userId, v.id, v.masterKey, "file too large");
  if (v.bytes !== null && head.size !== v.bytes) return reject(d, v.userId, v.id, v.masterKey, "size mismatch");

  // Only a file that was read and found wrong costs a strike. A failed download or tool is our problem: it throws, the job retries
  // and then gives the credit back (validate-upload.ts onFailure).
  const res = await d.media.withTempDir(async (dir) => {
    const path = `${dir}/in.mp4`;
    await d.storage.download(v.masterKey!, path);
    return d.media.validate(path);
  });
  if (!res.ok) return reject(d, v.userId, v.id, v.masterKey, res.problems.join("; ").slice(0, 300));

  if (!(await d.db.markVideo(v.id, { status: "ready", bytes: head.size, durationS: res.durationS }, ["validating"]))) return { ok: false, reason: "closed while validating" };
  // Only here: a clip that merely has the right size must not wipe the strikes of bad videos.
  await d.db.clearUploadStrikes(v.userId);
  const intro = await startIntro?.(v.id).catch((e: unknown) => {
    d.logger.error("intro could not start", { videoId: v.id, error: e instanceof Error ? e.message : String(e) });
    return false;
  });
  if (intro) return { ok: true };
  await prepareForApproval(d, v.id);
  return { ok: true };
}

export { accountCode };
