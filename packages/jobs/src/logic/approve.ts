// The dashboard and autopilot must agree on what "next free slot" means, so there is one copy of the slot maths (no dependencies).
import { assignSlots } from "@bloxreel/shared";
import type { Deps, DraftPost, GamePosting, VideoRow } from "../deps";
import { MIN } from "./common";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Never empty: what gets posted when the AI copy is missing. */
export function defaultDrafts(v: VideoRow, g: Pick<GamePosting, "gameName" | "platforms">): DraftPost[] {
  // Read plainly: parseRecipe refuses version 1 recipes. Without a hook the game name alone still makes a caption.
  const raw = (v.recipe as { hookText?: unknown } | null)?.hookText;
  const hook = typeof raw === "string" ? raw.trim() : "";
  const tag = g.gameName.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "").slice(0, 30);
  const caption = [hook && !/[.!?]$/.test(hook) ? `${hook}.` : hook, `The game is ${g.gameName} on Roblox.`].filter(Boolean).join(" ");
  const title = [hook, g.gameName].filter(Boolean).join(" | ").slice(0, 100);
  const hashtags = [...new Set([tag, "roblox", "robloxgames"].filter(Boolean))];
  return g.platforms.map((platform) => ({ platform, title: platform === "youtube" ? title : null, caption, hashtags }));
}

/**
 * ready -> awaiting_approval (with draft posts), then -> approved when autopilot is on.
 * Every step can run again: drafts are unique per platform, and status changes only from the expected status.
 * A free video moves on only once its owner has paid.
 */
export async function prepareForApproval(d: Deps, videoId: string): Promise<boolean> {
  const v = await d.db.getVideo(videoId);
  if (!v?.masterKey || !["ready", "awaiting_approval"].includes(v.status)) return false;
  if (v.isTrial && !(await d.db.hasPaid(v.userId))) return false;
  if (v.isTrial && !(await d.db.settleVersions(v.id))) return false; // only the newest version moves on
  const g = await d.db.getGamePosting(v.gameId);
  if (v.status === "ready") {
    await d.db.createDraftPosts(v, defaultDrafts(v, g));
    // AI copy is best effort: a brain outage must not hold back a valid video.
    await d.brain.writePostCopy(v.id).catch((e: unknown) => d.logger.warn("post copy failed", { videoId: v.id, error: errText(e) }));
    if (!(await d.db.markVideo(v.id, { status: "awaiting_approval" }, ["ready"]))) return false;
  }
  if (g.autopilot) await autoApprove(d, v, g);
  return true;
}

/** Autopilot: next free slot with the game's saved options. If that is not possible the video simply waits for the user. */
async function autoApprove(d: Deps, v: VideoRow, g: GamePosting): Promise<void> {
  for (let i = 0; i < 5; i++) {
    const [slot] = assignSlots(await d.db.listGameSlots(v.gameId), 1, g, d.now());
    if (slot === undefined) return;
    const r = await d.db.approveVideo(v.userId, v.id, slot);
    if (r === "slot_taken") continue; // another video of this game was faster
    if (r !== "ok") d.logger.info("autopilot: left for manual approval", { videoId: v.id, reason: r });
    return;
  }
}

/** Finished videos that never reached the approve list. With a userId: right after that user's payment. */
export async function advanceReady(d: Deps, userId?: string): Promise<number> {
  let n = 0;
  // The sweep leaves fresh ones to the job that is still working on them.
  for (const id of await d.db.listReadyVideos(userId ? { userId } : { before: d.now() - 30 * MIN })) {
    try {
      if (await prepareForApproval(d, id)) n++;
    } catch (e) {
      d.logger.warn("advance video failed", { videoId: id, error: errText(e) });
    }
  }
  return n;
}
