import type { Account, Video } from "@/lib/data/types";

const MAKING: Video["status"][] = ["reserved", "recording", "uploading", "validating"];
/** A paid video is "ready" only while its intro is made and joined. */
export const isMaking = (v: Pick<Video, "status" | "isTrial">) => MAKING.includes(v.status) || (v.status === "ready" && !v.isTrial);

const DEAD: Video["status"][] = ["failed", "refunded"];
type Linked = Pick<Video, "id" | "status" | "parentId">;

/** All live versions of one video, first to newest. A version that failed is not one. */
export function versions<V extends Linked>(videos: V[], of: V): V[] {
  const chain = [of];
  for (let v: V | undefined = of; v?.parentId && chain.length < 20; ) {
    v = videos.find((x) => x.id === v!.parentId);
    if (v) chain.unshift(v);
  }
  for (let v: V | undefined = of; v && chain.length < 20; ) {
    v = videos.find((x) => x.parentId === v!.id && !DEAD.includes(x.status));
    if (v) chain.push(v);
  }
  return chain.filter((v) => !DEAD.includes(v.status));
}

/** The newest free video and what the user should hear about it. null = none, or it already moved on to approval and posting. */
export function freeVideoState<V extends Pick<Video, "status" | "createdAt" | "isTrial" | "parentId">>(videos: V[]): { video: V; state: "making" | "ready" | "failed" } | null {
  // A change that failed leaves the version before it as it was.
  const video = videos.filter((v) => v.isTrial && !(v.parentId && DEAD.includes(v.status))).sort((a, b) => b.createdAt - a.createdAt)[0];
  if (!video) return null;
  if (isMaking(video)) return { video, state: "making" };
  if (video.status === "ready") return { video, state: "ready" };
  return video.status === "failed" || video.status === "refunded" ? { video, state: "failed" } : null;
}

export const hasPlan = (a: Pick<Account, "plan">) => a.plan !== null;
