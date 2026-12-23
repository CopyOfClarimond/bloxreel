import type { Deps } from "../deps";
import { prepareForApproval } from "./approve";
import { failVideo } from "./common";
import { accountCode } from "./validate";

export type RenderOutcome = { ok: boolean; reason?: string };

export async function renderTrial(d: Deps, videoId: string): Promise<RenderOutcome> {
  const v = await d.db.getVideo(videoId);
  if (!v || !v.isTrial || !["uploading", "validating"].includes(v.status)) return { ok: false, reason: "not renderable" };
  const clips = await d.db.listClipKeys(v.id);
  if (!clips.length || !v.recipe) {
    const reason = clips.length ? "no recipe" : "no clips";
    await failVideo(d, v.id, reason); // a retry cannot fix this: fail now instead of hanging in "validating"
    return { ok: false, reason };
  }

  if (!(await d.db.markVideo(v.id, { status: "validating" }, ["uploading", "validating"]))) return { ok: false, reason: "not renderable" };
  const base = `u/${v.userId}/v/${v.id}`;
  const masterKey = `${base}/master.mp4`;
  const previewKey = `${base}/preview.mp4`;

  const { durationS, masterBytes } = await d.media.withTempDir(async (dir) => {
    // Only what the video shows: the rest would only fill the disk.
    const used = new Set(((v.recipe as { shots?: { clipId: string }[] }).shots ?? []).map((s) => s.clipId));
    const local = await Promise.all(clips.filter((c) => used.has(c.clipId)).map(async (c, i) => {
      const path = `${dir}/clip${i}.mp4`;
      await d.storage.download(c.key, path);
      return { clipId: c.clipId, path };
    }));
    const { voiceId } = v.recipe as { voiceId?: string }, voicePath = `${dir}/voice.mp3`;
    if (voiceId) await d.storage.download(`${base}/voice/${voiceId}.mp3`, voicePath);
    const previewOut = `${dir}/preview.mp4`;
    const masterOut = `${dir}/master.mp4`;
    const r = await d.media.renderTrial({
      recipe: v.recipe,
      clips: local,
      ...(voiceId && { voicePath }),
      watermark: { text: "FREE PREVIEW \u00B7 BloxReel", accountCode: accountCode(v.userId) },
      previewOut,
      masterOut,
    });
    await d.storage.upload(masterOut, masterKey, "video/mp4");
    await d.storage.upload(previewOut, previewKey, "video/mp4");
    const head = await d.storage.headObject(masterKey);
    return { durationS: r.durationS, masterBytes: head?.size ?? 0 };
  });

  if (!(await d.db.markVideo(v.id, { status: "ready", masterKey, previewKey, bytes: masterBytes, durationS }, ["validating"]))) return { ok: false, reason: "closed while rendering" };
  // Paid while it was rendering: unlock now. Best effort, the hourly sweep does it too.
  await prepareForApproval(d, v.id).catch((e: unknown) => d.logger.warn("unlock failed", { videoId: v.id, error: e instanceof Error ? e.message : String(e) }));
  return { ok: true };
}
