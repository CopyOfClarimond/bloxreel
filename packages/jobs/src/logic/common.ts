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

/** AI text goes out on the user's channel, without a look when autopilot is on: text in a game can talk the AI into a link, so links go. */
export const noLinks = (s: string, gameName = "") =>
  s.replace(/(?:https?:\/\/|www\.)\S+|\b(?:[a-z0-9-]{1,63}\.)+(?:com|net|org|gg|co|xyz|link|shop|app|me|ly|tk|ru|site|online|info|io|tv|cc|to|ai|dev|live|store|us|uk|eu|de|fun|top|club|pro|vip|click|games?|space|website|biz)\b\S*/gi,
    // A game may be called "Paper.io".
    (m) => (gameName.toLowerCase().includes(m.toLowerCase().replace(/[.,!?]+$/, "")) ? m : "")).replace(/ {2,}/g, " ").trim();

export const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Mail people can turn off. The rest is about their money, their account or their posts and always goes out. */
export const OPTIONAL_MAIL: ReadonlySet<string> = new Set(["activation_nudge", "runway_low", "weekly_report", "win_back"]);

/** Every mail to a user goes through here. Claim first, send second; give the claim back if the send fails so a retry can send. */
export async function sendOnce(
  d: Deps, userId: string, to: string, template: string, ref: string, data: object,
): Promise<boolean> {
  const unsubToken = OPTIONAL_MAIL.has(template) ? await d.db.optionalMailToken(userId) : undefined;
  if (unsubToken === null) return false;
  if (!(await d.db.claimEmail(userId, template, ref))) return false;
  try {
    await d.sendEmail(template, to, data, unsubToken);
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

/** Fail a video that is still being made, give the credit back. A video that already got further is left alone. cap as in closeVideo. */
export async function failVideo(d: Deps, videoId: string, reason: string, cap: number | null = null): Promise<void> {
  await d.db.closeVideo(videoId, ["uploading", "validating", "failed"], reason, cap);
}
