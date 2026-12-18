import { LIMITS, PLAN_IDS, PLANS, parseRecipe, type Recipe, type Shot } from "@bloxreel/shared";
import type { Deps } from "../deps";
import { HiggsfieldError, type ClipInput, type Higgsfield } from "../higgsfield";
import { prepareForApproval } from "./approve";
import type { Sfx } from "../stitch";
import { MIN, dayKey } from "./common";

// AI intros (Pro, Studio) and the intro template, a title made by ffmpeg alone. The uploaded video is checked first and is 'ready' before anything here starts, so every failure simply means
// the normal video: the intro job moves it on, and if that job dies too, the hourly advanceReady sweep does (after 30 min).

/** Length of the AI clip in front of a has_ai video. The learning loop shifts its timeline by this. */
export const INTRO_S = 3;
/** Length of the intro template. */
export const TITLE_S = 1.4;
/** Per plan: intros a month, and at most one in every so many videos. Half the even spacing, so someone who films half of the plan's videos still gets every intro. */
export const INTRO_QUOTAS = Object.fromEntries(PLAN_IDS.flatMap((id) => {
  const { aiVideosPerMonth: n, videosPerMonth } = PLANS[id];
  return n ? [[id, { n, every: Math.floor(videosPerMonth / n / 2) }]] : [];
}));
const POLL_MS = 10_000;
const GIVE_UP_MS = 8 * MIN; // stays well inside the 30 min of the sweep
const MAX_INTRO_USD = 1;
const SUBMIT_TRIES = 3;

export interface IntroDeps {
  d: Deps;
  /** null = no Higgsfield keys. */
  hf: Higgsfield | null;
  jobs: {
    /** Takes one of the plan's intros of this month for this video. null = this video gets none. */
    claim(videoId: string, quotas: typeof INTRO_QUOTAS): Promise<string | null>;
    /** True for the first run only. */
    start(jobId: string): Promise<boolean>;
    setRequest(jobId: string, requestId: string, costUsd: number): Promise<void>;
    /** Gives the intro back. Does nothing to a finished job. */
    fail(jobId: string, status: "failed" | "nsfw", reason: string): Promise<void>;
    /** Swaps the video's file. Returns the old key, or null if the video moved on without the intro. */
    finish(jobId: string, r: { masterKey: string; introKey: string; bytes: number; durationS: number }): Promise<string | null>;
    clips(videoId: string): Promise<{ clipId: string; key: string; score: number }[]>;
    /** USD left of the plan's AI budget this month. */
    aiLeft(userId: string): Promise<number>;
    recordSpend(u: { userId: string; videoId: string; model: string; seconds: number; costUsd: number }): Promise<void>;
  };
  media: {
    grabFrame(clip: string, atS: number, focus: { x: number; y: number }, out: string): Promise<void>;
    joinIntro(a: { intro: string; introS: number; video: string; trackId: string; out: string; sfx?: [Sfx, Sfx] }): Promise<void>;
    makeTitle(a: { video: string; name: string; seconds: number; out: string }): Promise<void>;
  };
  sleep(ms: number): Promise<void>;
}
/** No jobId = the intro template. */
export type IntroPayload = { jobId?: string; videoId: string };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const paused = async (d: Deps) => ["batches", "all"].includes(await d.db.getKillSwitch());

/** Called once the upload passed its checks. True = the intro job finishes this video. */
export async function beginIntro(x: IntroDeps, videoId: string, enqueue: (p: IntroPayload) => Promise<unknown>): Promise<boolean> {
  const jobId = x.hf && !(await paused(x.d)) ? await x.jobs.claim(videoId, INTRO_QUOTAS) : null;
  if (jobId) {
    try {
      await enqueue({ jobId, videoId });
      return true;
    } catch (e) {
      await x.jobs.fail(jobId, "failed", `could not start: ${errText(e)}`);
      return false;
    }
  }
  const v = await x.d.db.getVideo(videoId);
  if (!v || !(await x.d.db.getGamePosting(v.gameId)).introTemplate) return false;
  await enqueue({ videoId }); // a dead queue throws: the caller goes on with the normal video
  return true;
}

export async function makeIntro(x: IntroDeps, p: IntroPayload): Promise<{ state: "done" | "failed" | "skipped"; reason?: string }> {
  if (p.jobId && !(await x.jobs.start(p.jobId))) return { state: "skipped" };
  let reason: string | undefined;
  try {
    await (p.jobId ? build(x, { jobId: p.jobId, videoId: p.videoId }) : addTitle(x, p.videoId));
  } catch (e) {
    reason = errText(e);
    await giveUp(x, p, reason, e instanceof Refused ? "nsfw" : "failed");
    return { state: "failed", reason };
  }
  await prepareForApproval(x.d, p.videoId);
  return { state: "done" };
}

/** The normal video goes on without an intro. Also for a run that crashed or ran out of time. */
export async function giveUp(x: IntroDeps, p: IntroPayload, reason: string, status: "failed" | "nsfw" = "failed"): Promise<void> {
  x.d.logger.error("intro not made, the normal video goes on", { ...p, reason });
  if (p.jobId) await x.jobs.fail(p.jobId, status, reason.slice(0, 300)).catch((e: unknown) => x.d.logger.error("AI intro could not be given back", { ...p, error: errText(e) }));
  await prepareForApproval(x.d, p.videoId);
}

class Refused extends Error {}

/** The game's name over the video's own blurred opening. Costs nothing, so there is no quota and no AI label. */
async function addTitle(x: IntroDeps, videoId: string): Promise<void> {
  const { d, media } = x;
  const v = await d.db.getVideo(videoId);
  if (!v?.masterKey || v.status !== "ready") throw new Error("the video moved on");
  if ((v.durationS ?? 0) + TITLE_S > LIMITS.videoSeconds.max) throw new Error("no room for an intro");
  const { gameName } = await d.db.getGamePosting(v.gameId);
  const { trackId } = parseRecipe(v.recipe).music;
  const masterKey = `u/${v.userId}/v/${v.id}/master.mp4`;
  await d.media.withTempDir(async (dir) => {
    const intro = `${dir}/title.mp4`, video = `${dir}/video.mp4`, out = `${dir}/out.mp4`;
    await d.storage.download(v.masterKey!, video);
    await media.makeTitle({ video, name: gameName, seconds: TITLE_S, out: intro });
    await media.joinIntro({ intro, introS: TITLE_S, video, trackId, out, sfx: [{ name: "whoosh", atS: 0, volume: 0.6 }, { name: "hit", atS: 0.16, volume: 0.9 }] });
    const check = await d.media.validate(out);
    if (!check.ok) throw new Error(`joined video is not valid: ${check.problems.join("; ")}`);
    await d.storage.upload(out, masterKey, "video/mp4");
    const bytes = (await d.storage.headObject(masterKey))?.size;
    if (!bytes) throw new Error("joined video was not stored");
    if (!(await d.db.markVideo(v.id, { masterKey, bytes, durationS: check.durationS, introS: TITLE_S }, ["ready"]))) {
      await d.storage.deleteObject(masterKey);
      throw new Error("the video moved on");
    }
    if (v.masterKey !== masterKey) await d.storage.deleteObject(v.masterKey!).catch((e: unknown) => d.logger.warn("old master not deleted", { videoId, error: errText(e) }));
  });
}

async function build(x: IntroDeps, { jobId, videoId }: Required<IntroPayload>): Promise<void> {
  const { d, hf, jobs } = x;
  const v = await d.db.getVideo(videoId);
  if (!v?.masterKey || v.status !== "ready") throw new Error("the video moved on");
  if (!hf || (await paused(d))) throw new Error("AI intros are switched off");
  if ((v.durationS ?? 0) + INTRO_S > LIMITS.videoSeconds.max) throw new Error("no room for an intro");
  const recipe = parseRecipe(v.recipe);
  const pick = bestShot(recipe, await jobs.clips(videoId));
  const base = `u/${v.userId}/v/${v.id}`;
  const frameKey = `${base}/intro-frame.jpg`;
  const introKey = `${base}/intro.mp4`;
  const masterKey = `${base}/master.mp4`;

  await d.media.withTempDir(async (dir) => {
    await d.storage.download(pick.key, `${dir}/clip.mp4`);
    await x.media.grabFrame(`${dir}/clip.mp4`, (pick.shot.startS + pick.shot.endS) / 2, pick.shot.focus ?? { x: 0.5, y: 0.5 }, `${dir}/frame.jpg`);
    await d.storage.upload(`${dir}/frame.jpg`, frameKey, "image/jpeg");
  });

  try {
    const url = await generate(x, hf, jobId, v, { prompt: introPrompt(recipe), imageUrl: await d.storage.signedGetUrl(frameKey, 3600) });
    await d.media.withTempDir(async (dir) => {
      const intro = `${dir}/intro.mp4`, video = `${dir}/video.mp4`, out = `${dir}/out.mp4`;
      await hf.download(url, intro);
      await d.storage.upload(intro, introKey, "video/mp4");
      await d.storage.download(v.masterKey!, video);
      await x.media.joinIntro({ intro, introS: INTRO_S, video, trackId: recipe.music.trackId, out });
      const check = await d.media.validate(out);
      if (!check.ok) throw new Error(`joined video is not valid: ${check.problems.join("; ")}`);
      await d.storage.upload(out, masterKey, "video/mp4");
      const bytes = (await d.storage.headObject(masterKey))?.size;
      if (!bytes) throw new Error("joined video was not stored");
      const old = await jobs.finish(jobId, { masterKey, introKey, bytes, durationS: check.durationS });
      if (!old) {
        await Promise.all([masterKey, introKey].map((k) => d.storage.deleteObject(k)));
        throw new Error("the video moved on");
      }
      if (old !== masterKey) await d.storage.deleteObject(old).catch((e: unknown) => d.logger.warn("old master not deleted", { videoId, error: errText(e) }));
    });
  } finally {
    await d.storage.deleteObject(frameKey).catch(() => {});
  }
}

/** Budget, submit, wait. Returns the address of the finished clip. */
async function generate(x: IntroDeps, hf: Higgsfield, jobId: string, v: { id: string; userId: string }, input: ClipInput): Promise<string> {
  const { d, jobs } = x;
  const costUsd = await hf.estimateUsd(input);
  if (costUsd > MAX_INTRO_USD) throw new Error(`too expensive: $${costUsd}`);
  const today = dayKey(d.now());
  const [left, day] = await Promise.all([
    jobs.aiLeft(v.userId),
    d.db.getAiSpendSince(Date.parse(`${today}T00:00:00Z`)),
  ]);
  if (costUsd > left) throw new Error("the plan's AI budget for this month is used up");
  // Same line as spendWatch, which only looks once an hour.
  if (d.config.dailySpendAlertUsd > 0 && day + costUsd > 2 * d.config.dailySpendAlertUsd) throw new Error("the daily AI budget is used up");

  let requestId = "";
  for (let i = 1; !requestId; i++) {
    try {
      requestId = await hf.submit(input, jobId);
    } catch (e) {
      if (!(e instanceof HiggsfieldError && e.retry) || i >= SUBMIT_TRIES) throw e;
      await x.sleep(POLL_MS);
    }
  }
  await jobs.setRequest(jobId, requestId, costUsd);

  const spend = () => jobs.recordSpend({ userId: v.userId, videoId: v.id, model: hf.model, seconds: hf.clipS, costUsd });
  const until = d.now() + GIVE_UP_MS;
  while (d.now() < until) {
    await x.sleep(POLL_MS);
    const s = await hf.status(requestId).catch((e: unknown) => {
      if (e instanceof HiggsfieldError && e.retry) return { status: "working" as const };
      throw e;
    });
    if (s.status === "completed") {
      await spend(); // only finished clips are charged
      return s.url;
    }
    if (s.status === "nsfw") throw new Refused("refused by Higgsfield's content check");
    if (s.status === "failed") throw new Error("Higgsfield could not make the clip");
  }
  if (!(await hf.cancel(requestId))) await spend(); // already running: it will be charged
  throw new Error("Higgsfield took too long");
}

/** The edit's highest-scored moment. Only shots of this video's own uploaded clips count. */
export function bestShot(recipe: Recipe, clips: { clipId: string; key: string; score: number }[]): { shot: Shot; key: string } {
  const own = recipe.shots.flatMap((shot) => {
    const c = clips.find((x) => x.clipId === shot.clipId);
    return c ? [{ shot, key: c.key, score: c.score }] : [];
  });
  const best = own.sort((a, b) => b.score - a.score)[0];
  if (!best) throw new Error("no clip to take a picture from");
  return best;
}

/** The story is data from the game: only plain words of it get in, no brand, no digits, nothing that could be drawn as text. */
export function introPrompt(recipe: Recipe): string {
  const scene = recipe.story.goal.replace(/\S*roblox\S*/gi, " ").replace(/[^\p{L}\s,'-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return [
    "Slow cinematic camera push-in on exactly this video game scene, soft dramatic light, gentle natural movement.",
    "Keep the same characters, objects, places, colours and blocky 3D game look as the picture.",
    ...(scene ? [`What is going on: ${scene}.`] : []),
    "Add nothing that is not in the picture: no new characters, no real people, no text, no letters or numbers, no logos, no watermarks.",
  ].join(" ");
}
