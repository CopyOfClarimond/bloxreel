export * from "./deps";
export { publishPost, publishRetriesExhausted } from "./logic/publish";
export { checkPostStatus, STATUS_MAX_CHECKS } from "./logic/status";
export { dueToDispatch } from "./logic/dispatch";
export { pullStats } from "./logic/stats";
export { refreshTokens } from "./logic/refresh";
export { validateVideo } from "./logic/validate";
export { renderTrial } from "./logic/render-trial";
export { lifecycle, cleanupFailed } from "./logic/lifecycle";
export { renewalReminders, runwayAlerts, weeklyReports } from "./logic/reminders";
export { activationNudges, deletionWarnings, winBacks } from "./logic/nudges";
export { spendWatch } from "./logic/spend";
export { toTemplateProps } from "./email-props";
export { IDS } from "./trigger/ids";
export { failVideo } from "./logic/common";

// TODO next session: src/deps.real.ts (Supabase service client + R2 S3 client, endpoint
// https://<account>.r2.cloudflarestorage.com, region "auto") and src/trigger/*.ts wrappers.
// Trigger v4.9.6 API verified: task({id, concurrency:{perKey:1}, retry, onFailure, run}),
// trigger(payload,{concurrencyKey, idempotencyKey, delay}), schedules.task({cron}).
