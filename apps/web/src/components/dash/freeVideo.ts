import type { Account, Video } from "@/lib/data/types";

const MAKING: Video["status"][] = ["reserved", "recording", "uploading", "validating"];
/** A paid video is "ready" only while its intro is made and joined. */
export const isMaking = (v: Pick<Video, "status" | "isTrial">) => MAKING.includes(v.status) || (v.status === "ready" && !v.isTrial);

/** The newest free video and what the user should hear about it. null = none, or it already moved on to approval and posting. */
export function freeVideoState<V extends Pick<Video, "status" | "createdAt" | "isTrial">>(videos: V[]): { video: V; state: "making" | "ready" | "failed" } | null {
  const video = videos.filter((v) => v.isTrial).sort((a, b) => b.createdAt - a.createdAt)[0];
  if (!video) return null;
  if (isMaking(video)) return { video, state: "making" };
  if (video.status === "ready") return { video, state: "ready" };
  return video.status === "failed" || video.status === "refunded" ? { video, state: "failed" } : null;
}

export const hasPlan = (a: Pick<Account, "plan">) => a.plan !== null;
