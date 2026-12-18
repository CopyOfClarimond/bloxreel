import type { Deps } from "../deps";
import { DAY, HOUR, dayKey, sendOnce } from "./common";

export const fmtDate = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** GROWTH 2.7: not linked / no first video after 1 h and 24 h. Not sent after 3 days (old sign-ups are not chased). */
export async function activationNudges(d: Deps): Promise<number> {
  const now = d.now();
  let sent = 0;
  for (const t of await d.db.listNudgeTargets(now - 3 * DAY)) {
    const age = now - t.sinceMs;
    const hours = age >= DAY ? 24 : age >= HOUR ? 1 : null;
    if (!hours) continue;
    const user = await d.db.getUser(t.userId);
    if (!user || user.blockedAt) continue;
    if (await sendOnce(d, t.userId, t.email, "activation_nudge", `${t.step}:${hours}`, { step: t.step, hours })) sent++;
  }
  return sent;
}

/** GROWTH 4: day 5 "free videos are deleted in 2 days", one mail per deletion day. The previews really are deleted at day 7 (lifecycle). */
export async function deletionWarnings(d: Deps): Promise<number> {
  const now = d.now();
  let sent = 0;
  for (const v of await d.db.listUnpaidTrialVideos(now - 7 * DAY, now - 5 * DAY)) {
    const at = v.createdAt + 7 * DAY;
    if (await sendOnce(d, v.userId, v.email, "deletion_warning", dayKey(at), { deleteDate: fmtDate(at) })) sent++;
  }
  return sent;
}

/** GROWTH 5: win-back email 30 days after cancelling; a one-week catch-up window. */
export async function winBacks(d: Deps): Promise<number> {
  const now = d.now();
  let sent = 0;
  for (const u of await d.db.listWinBackCandidates(now - 37 * DAY, now - 30 * DAY)) {
    if (await sendOnce(d, u.userId, u.email, "win_back", "day30", {})) sent++;
  }
  return sent;
}
