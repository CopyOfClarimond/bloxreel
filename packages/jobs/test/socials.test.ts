import { expect, it } from "vitest";
import { activationNudges, winBacks } from "../src/logic/nudges";
import { renewalReminders, runwayAlerts, weeklyReports } from "../src/logic/reminders";
import { tidySocials } from "../src/logic/socials";
import { T0, makeDeps } from "./fakes";

it("removes stale accounts and ones only Zernio still has; a failed removal keeps the row for tomorrow", async () => {
  const removed: string[] = [];
  const { deps, db } = makeDeps({
    zernioAccounts: {
      list: async () => ["zacc1", "lost"], // zacc1 has a row, "lost" does not
      remove: async (id) => { if (id === "down") throw new Error("503"); removed.push(id); },
    },
  });
  db.staleSocials = [{ id: "a", userId: "u1", zernioAccountId: "down" }, { id: "b", userId: "u1", zernioAccountId: "old" }];
  expect(await tidySocials(deps)).toEqual({ stale: 1, orphans: 1 });
  expect(db.disconnected).toEqual(["b"]);
  expect(removed).toEqual(["old", "lost"]);
});

it("every optional mail carries the unsubscribe token and stops once it is used; billing mail goes on", async () => {
  const { deps, db, sent } = makeDeps();
  const u = { userId: "u1", email: "u1@x.io" };
  const all = async () => {
    db.emails.clear();
    db.emailTimes.clear();
    sent.length = 0;
    db.nudges = [{ ...u, step: "install", sinceMs: T0 - 2 * 3_600_000 }];
    db.winBack = [u];
    db.runway = [{ ...u, gameId: "g", gameName: "G", lastSlotAt: null }];
    db.weekly = [{ ...u, posts: 1, views: 1, likes: 0, comments: 0, shares: 0, bestTitle: null, bestViews: 0 }];
    db.renewing = [{ ...u, subId: "s", plan: "pro", interval: "month", periodEnd: T0, resumes: true }];
    for (const job of [activationNudges, winBacks, runwayAlerts, weeklyReports, renewalReminders]) await job(deps);
    return sent.map((s) => [s.template, s.unsubToken]);
  };
  expect(await all()).toEqual([["activation_nudge", "tok-u1"], ["win_back", "tok-u1"], ["runway_low", "tok-u1"], ["weekly_report", "tok-u1"], ["renewal_reminder", undefined]]);
  expect(sent.at(-1)!.data).toMatchObject({ resumes: true });
  db.mailOff.add("u1");
  expect(await all()).toEqual([["renewal_reminder", undefined]]);
});
