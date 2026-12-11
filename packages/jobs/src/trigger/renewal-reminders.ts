import { schedules } from "@trigger.dev/sdk";
import { renewalReminders, runwayAlerts, weeklyReports } from "../logic/reminders";
import { deps } from "./deps";
import { IDS } from "./ids";

export const renewalRemindersTask = schedules.task({ id: IDS.renewalReminders, cron: "0 9 * * *", run: async () => ({ sent: await renewalReminders(deps()) }) });
export const runwayAlertsTask = schedules.task({ id: IDS.runwayAlerts, cron: "0 10 * * *", run: async () => ({ sent: await runwayAlerts(deps()) }) });
export const weeklyReportsTask = schedules.task({ id: IDS.weeklyReports, cron: "0 9 * * 1", run: async () => ({ sent: await weeklyReports(deps()) }) });
