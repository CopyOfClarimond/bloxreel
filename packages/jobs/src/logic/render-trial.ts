import type { Deps } from "../deps";
import { accountCode } from "./validate";

export type RenderOutcome = { ok: boolean; reason?: string };

export async function renderTrial(d: Deps, videoId: string): Promise<RenderOutcome> {
  const v = await d.db.getVideo(videoId);
  if (!v || !v.isTrial || ["ready", "failed", "refunded", "posted"].includes(v.status)) return { ok: false, reason: "not renderable" };
  const clips = await d.db.listClipKeys(v.id);
  if (!clips.length) return { ok: false, reason: "no clips" };

  await d.db.markVideo(v.id, { status: "validating" });
  const base = `u/${v.userId}/v/${v.id}`;
  const masterKey = `${base}/master.mp4`;
  const previewKey = `${base}/preview.mp4`;

  const { durationS, masterBytes } = await d.media.withTempDir(async (dir) => {
    const local = await Promise.all(clips.map(async (c, i) => {
      const path = `${dir}/clip${i}.mp4`;
      await d.storage.download(c.key, path);
      return { clipId: c.clipId, path };
    }));
    const previewOut = `${dir}/preview.mp4`;
    const masterOut = `${dir}/master.mp4`;
    const r = await d.media.renderTrial({
      recipe: v.recipe,
      clips: local,
      watermark: { text: "FREE PREVIEW \u00B7 BloxReel", accountCode: accountCode(v.userId) },
      previewOut,
      masterOut,
    });
    await d.storage.upload(masterOut, masterKey, "video/mp4");
    await d.storage.upload(previewOut, previewKey, "video/mp4");
    const head = await d.storage.headObject(masterKey);
    return { durationS: r.durationS, masterBytes: head?.size ?? 0 };
  });

  await d.db.markVideo(v.id, { status: "ready", masterKey, previewKey, bytes: masterBytes, durationS });
  return { ok: true };
}
