import type { Deps } from "../deps";
import { DAY, sendOnce } from "./common";

export async function renewalReminders(d: Deps): Promise<number> {
  const now = d.now();
  const subs = await d.db.listRenewingSubs(now + 3 * DAY, now + 4 * DAY);
  let sent = 0;
  for (const s of subs) {
    const ok = await sendOnce(d, s.userId, s.email, "renewal_reminder", `${s.subId}:${s.periodEnd}`, {
      plan: s.plan,
      interval: s.interval,
      renewsAt: new Date(s.periodEnd).toISOString(),
      resumes: !!s.resumes,
    });
    if (ok) sent++;
  }
  return sent;
}

export async function runwayAlerts(d: Deps): Promise<number> {
  const now = d.now();
  let sent = 0;
  for (const g of await d.db.listRunwayGames()) {
    const days = g.lastSlotAt === null ? 0 : Math.max(0, (g.lastSlotAt - now) / DAY);
    if (days > 3) continue;
    if (await d.db.emailSentSince(g.userId, "runway_low", `${g.gameId}:`, now - 3 * DAY)) continue;
    if (await sendOnce(d, g.userId, g.email, "runway_low", `${g.gameId}:${now}`, { gameName: g.gameName, daysLeft: Math.floor(days) })) sent++;
  }
  return sent;
}

export async function weeklyReports(d: Deps): Promise<number> {
  const now = d.now();
  const week = new Date(now).toISOString().slice(0, 10);
  let sent = 0;
  for (const t of await d.db.getWeeklyTotals(now - 7 * DAY)) {
    if (t.posts === 0) continue;
    const { userId, email, ...data } = t;
    if (await sendOnce(d, userId, email, "weekly_report", `week:${week}`, data)) sent++;
  }
  return sent;
}
