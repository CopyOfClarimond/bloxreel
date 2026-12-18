import { describe, expect, it } from "vitest";
import { IDS } from "../src/trigger/ids";
import { checkPostStatusTask } from "../src/trigger/check-post-status";
import { cleanupStuckTask, lifecycleTask } from "../src/trigger/lifecycle";
import { collectStatsTask } from "../src/trigger/collect-stats";
import { dispatchTask } from "../src/trigger/dispatch";
import { makeIntroTask } from "../src/trigger/make-intro";
import { publishPostTask } from "../src/trigger/publish-post";
import { renderTrialTask } from "../src/trigger/render-trial";
import { renewalRemindersTask, runwayAlertsTask, weeklyReportsTask } from "../src/trigger/renewal-reminders";
import { activationNudgesTask, retentionEmailsTask } from "../src/trigger/nudges";
import { sendEmailTask } from "../src/trigger/send-email";
import { spendWatchTask } from "../src/trigger/spend-watch";
import { studyGamesTask } from "../src/trigger/learn";
import { unlockTrialTask } from "../src/trigger/unlock-trial";
import { validateUploadTask } from "../src/trigger/validate-upload";

describe("trigger wrappers", () => {
  it("every id in IDS is registered by exactly one task, with the same string", () => {
    const tasks = [publishPostTask, checkPostStatusTask, dispatchTask, collectStatsTask, validateUploadTask, makeIntroTask, renderTrialTask, unlockTrialTask,
      lifecycleTask, cleanupStuckTask, renewalRemindersTask, runwayAlertsTask, weeklyReportsTask, spendWatchTask, sendEmailTask, activationNudgesTask, retentionEmailsTask, studyGamesTask];
    expect(tasks.map((t) => t.id).sort()).toEqual(Object.values(IDS).sort());
  });
});
