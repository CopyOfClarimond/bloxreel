import { describe, expect, it } from "vitest";
import { IDS } from "../src/trigger/ids";
import { checkPostStatusTask } from "../src/trigger/check-post-status";
import { cleanupStuckTask, lifecycleTask } from "../src/trigger/lifecycle";
import { collectStatsTask } from "../src/trigger/collect-stats";
import { dispatchTask } from "../src/trigger/dispatch";
import { publishPostTask } from "../src/trigger/publish-post";
import { refreshTokensTask } from "../src/trigger/refresh-tokens";
import { renderTrialTask } from "../src/trigger/render-trial";
import { renewalRemindersTask, runwayAlertsTask, weeklyReportsTask } from "../src/trigger/renewal-reminders";
import { activationNudgesTask, retentionEmailsTask } from "../src/trigger/nudges";
import { sendEmailTask } from "../src/trigger/send-email";
import { spendWatchTask } from "../src/trigger/spend-watch";
import { validateUploadTask } from "../src/trigger/validate-upload";

describe("trigger wrappers", () => {
  it("every id in IDS is registered by exactly one task, with the same string", () => {
    const tasks = [publishPostTask, checkPostStatusTask, dispatchTask, collectStatsTask, refreshTokensTask, validateUploadTask, renderTrialTask,
      lifecycleTask, cleanupStuckTask, renewalRemindersTask, runwayAlertsTask, weeklyReportsTask, spendWatchTask, sendEmailTask, activationNudgesTask, retentionEmailsTask];
    expect(tasks.map((t) => t.id).sort()).toEqual(Object.values(IDS).sort());
  });
});
