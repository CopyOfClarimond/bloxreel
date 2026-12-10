import type { ErrorKind } from "@bloxreel/platforms";
import type { Deps, SocialRow } from "../deps";

export const MIN = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

/** Duck-typed so tests need no platform module at runtime. */
export function platformErrorKind(e: unknown): ErrorKind | null {
  const x = e as { name?: string; kind?: ErrorKind } | null;
  return x && x.name === "PlatformError" && x.kind ? x.kind : null;
}

export const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Claim first, send second; give the claim back if the send fails so a retry can send. */
export async function sendOnce(
  d: Deps, userId: string, to: string, template: string, ref: string, data: object,
): Promise<boolean> {
  if (!(await d.db.claimEmail(userId, template, ref))) return false;
  try {
    await d.sendEmail(template, to, data);
  } catch (e) {
    await d.db.unclaimEmail(userId, template, ref);
    throw e;
  }
  return true;
}

/** Social token died: flag it and tell the user, at most once per social per day. */
export async function markNeedsReconnect(d: Deps, social: SocialRow): Promise<void> {
  await d.db.markSocial(social.id, "needs_reconnect");
  const user = await d.db.getUser(social.userId);
  if (!user) return;
  await sendOnce(d, user.id, user.email, "reconnect_needed", `${social.id}:${dayKey(d.now())}`, {
    platform: social.platform,
    handle: social.handle,
  });
}

/** Fail a video, give the credit back. Used by validate, cleanup and the trial render. */
export async function failVideo(d: Deps, videoId: string, reason: string): Promise<void> {
  await d.db.markVideo(videoId, { status: "failed", error: reason });
  await d.db.refundVideo(videoId, reason);
}
