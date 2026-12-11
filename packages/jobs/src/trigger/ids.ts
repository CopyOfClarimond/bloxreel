// Plain string ids. The web app triggers by these strings (tasks.trigger("validate-upload", ...)), so never rename without grepping apps/web.
export const IDS = {
  publishPost: "publish-post",
  checkPostStatus: "check-post-status",
  dispatch: "dispatch",
  collectStats: "collect-stats",
  refreshTokens: "refresh-tokens",
  validateUpload: "validate-upload",
  renderTrial: "render-trial",
  lifecycle: "lifecycle",
  cleanupStuck: "cleanup-stuck",
  renewalReminders: "renewal-reminders",
  runwayAlerts: "runway-alerts",
  weeklyReports: "weekly-reports",
  activationNudges: "activation-nudges",
  retentionEmails: "retention-emails",
  spendWatch: "spend-watch",
  sendEmail: "send-email",
} as const;
