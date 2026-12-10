import type { Deps } from "../deps";
import { failVideo } from "./common";

const MAX_STRIKES = 3;
const accountCode = (userId: string) => userId.replace(/-/g, "").slice(0, 8).toUpperCase();

export type ValidateOutcome = { ok: true } | { ok: false; reason: string };

async function reject(d: Deps, userId: string, videoId: string, key: string | null, reason: string): Promise<ValidateOutcome> {
  if (key) await d.storage.deleteObject(key);
  await failVideo(d, videoId, reason);
  const strikes = await d.db.addUploadStrike(userId);
  await d.db.audit(userId, "upload_rejected", { videoId, reason, strikes });
  if (strikes >= MAX_STRIKES) d.logger.warn("user hit upload strike limit", { userId, strikes });
  return { ok: false, reason };
}

export async function validateVideo(d: Deps, videoId: string): Promise<ValidateOutcome> {
  const v = await d.db.getVideo(videoId);
  if (!v || !["uploading", "validating"].includes(v.status)) return { ok: false, reason: "not validating" };
  if (!v.masterKey) return reject(d, v.userId, v.id, null, "no master key");
  await d.db.markVideo(v.id, { status: "validating" });

  const head = await d.storage.headObject(v.masterKey);
  if (!head) return reject(d, v.userId, v.id, null, "uploaded object missing");
  if (head.size > d.config.maxUploadBytes) return reject(d, v.userId, v.id, v.masterKey, "file too large");
  if (v.bytes !== null && head.size !== v.bytes) return reject(d, v.userId, v.id, v.masterKey, "size mismatch");

  const res = await d.media.withTempDir(async (dir) => {
    const path = `${dir}/in.mp4`;
    await d.storage.download(v.masterKey!, path);
    return d.media.validate(path);
  }).catch((e: unknown) => ({ ok: false, problems: [`unreadable: ${e instanceof Error ? e.message : String(e)}`], durationS: 0 }));
  if (!res.ok) return reject(d, v.userId, v.id, v.masterKey, res.problems.join("; ").slice(0, 300));

  await d.db.markVideo(v.id, { status: "ready", bytes: head.size, durationS: res.durationS });
  // Captions are best effort: a brain outage must not fail a valid video.
  await d.brain.writePostCopy(v.id).catch((e: unknown) =>
    d.logger.warn("post copy failed", { videoId: v.id, error: e instanceof Error ? e.message : String(e) }));
  return { ok: true };
}

export { accountCode };
