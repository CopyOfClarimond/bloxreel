import { LIMITS, parseRecipe } from "@bloxreel/shared";
import type { Deps } from "../deps";
import { prepareForApproval } from "./approve";
import type { Sfx } from "../stitch";

// The intro template, a title made by ffmpeg alone. The uploaded video is checked first and is 'ready' before anything here starts, so every failure simply means
// the normal video: the intro job moves it on, and if that job dies too, the hourly advanceReady sweep does (after 30 min).

/** Length of the intro template. */
export const TITLE_S = 1.4;

export interface IntroDeps {
  d: Deps;
  media: {
    joinIntro(a: { intro: string; introS: number; video: string; trackId: string; out: string; sfx: [Sfx, Sfx] }): Promise<void>;
    makeTitle(a: { video: string; name: string; seconds: number; out: string }): Promise<void>;
  };
}
export type IntroPayload = { videoId: string };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Called once the upload passed its checks. True = the intro job finishes this video. */
export async function beginIntro(x: IntroDeps, videoId: string, enqueue: (p: IntroPayload) => Promise<unknown>): Promise<boolean> {
  const v = await x.d.db.getVideo(videoId);
  if (!v || !(await x.d.db.getGamePosting(v.gameId)).introTemplate) return false;
  await enqueue({ videoId }); // a dead queue throws: the caller goes on with the normal video
  return true;
}

export async function makeIntro(x: IntroDeps, p: IntroPayload): Promise<{ state: "done" | "failed"; reason?: string }> {
  try {
    await addTitle(x, p.videoId);
  } catch (e) {
    const reason = errText(e);
    await giveUp(x, p, reason);
    return { state: "failed", reason };
  }
  await prepareForApproval(x.d, p.videoId);
  return { state: "done" };
}

/** The normal video goes on without an intro. Also for a run that crashed or ran out of time. */
export async function giveUp(x: IntroDeps, p: IntroPayload, reason: string): Promise<void> {
  x.d.logger.error("intro not made, the normal video goes on", { ...p, reason });
  await prepareForApproval(x.d, p.videoId);
}

/** The game's name over the video's own blurred opening. */
async function addTitle(x: IntroDeps, videoId: string): Promise<void> {
  const { d, media } = x;
  const v = await d.db.getVideo(videoId);
  if (!v?.masterKey || v.status !== "ready") throw new Error("the video moved on");
  if ((v.durationS ?? 0) + TITLE_S > LIMITS.videoSeconds.max) throw new Error("no room for an intro");
  const { gameName } = await d.db.getGamePosting(v.gameId);
  const { trackId } = parseRecipe(v.recipe).music;
  // Its own file: the live one is never written over, and a failed run removes only what it made.
  const masterKey = `u/${v.userId}/v/${v.id}/master-intro.mp4`;
  if (v.masterKey === masterKey) throw new Error("already has an intro");
  await d.media.withTempDir(async (dir) => {
    const intro = `${dir}/title.mp4`, video = `${dir}/video.mp4`, out = `${dir}/out.mp4`;
    await d.storage.download(v.masterKey!, video);
    await media.makeTitle({ video, name: gameName, seconds: TITLE_S, out: intro });
    await media.joinIntro({ intro, introS: TITLE_S, video, trackId, out, sfx: [{ name: "whoosh", atS: 0, volume: 0.6 }, { name: "hit", atS: 0.16, volume: 0.9 }] });
    const check = await d.media.validate(out);
    if (!check.ok) throw new Error(`joined video is not valid: ${check.problems.join("; ")}`);
    let bytes: number | undefined;
    try {
      await d.storage.upload(out, masterKey, "video/mp4");
      bytes = (await d.storage.headObject(masterKey))?.size;
      if (!bytes) throw new Error("joined video was not stored");
    } catch (e) {
      await d.storage.deleteObject(masterKey).catch(() => {});
      throw e;
    }
    if (!(await d.db.markVideo(v.id, { masterKey, bytes, durationS: check.durationS, introS: TITLE_S }, ["ready"]))) {
      await d.storage.deleteObject(masterKey);
      throw new Error("the video moved on");
    }
    await d.storage.deleteObject(v.masterKey!).catch((e: unknown) => d.logger.warn("old master not deleted", { videoId, error: errText(e) }));
  });
}
