import type { ReactElement } from "react";
import { SignInCode, type SignInCodeProps } from "./templates/sign_in_code";
import { DownloadLink, type DownloadLinkProps } from "./templates/download_link";
import { FreeVideoReady, type FreeVideoReadyProps } from "./templates/free_video_ready";
import { BatchReady, type BatchReadyProps } from "./templates/batch_ready";
import { RunwayLow, type RunwayLowProps } from "./templates/runway_low";
import { ReconnectNeeded, type ReconnectNeededProps } from "./templates/reconnect_needed";
import { PostFailed, type PostFailedProps } from "./templates/post_failed";
import { RenewalReminder, type RenewalReminderProps } from "./templates/renewal_reminder";
import { PaymentFailed, type PaymentFailedProps } from "./templates/payment_failed";
import { WeeklyReport, type WeeklyReportProps } from "./templates/weekly_report";
import { SpendAlert, type SpendAlertProps } from "./templates/spend_alert";
import { CancelFailed, type CancelFailedProps } from "./templates/cancel_failed";
import { AccountDeleted, type AccountDeletedProps } from "./templates/account_deleted";
import { ActivationNudge, type ActivationNudgeProps } from "./templates/activation_nudge";
import { DeletionWarning, type DeletionWarningProps } from "./templates/deletion_warning";
import { WinBack, type WinBackProps } from "./templates/win_back";
import { NewSignIn, type NewSignInProps } from "./templates/new_sign_in";

export type TemplateProps = {
  sign_in_code: SignInCodeProps;
  download_link: DownloadLinkProps;
  free_video_ready: FreeVideoReadyProps;
  batch_ready: BatchReadyProps;
  runway_low: RunwayLowProps;
  reconnect_needed: ReconnectNeededProps;
  post_failed: PostFailedProps;
  renewal_reminder: RenewalReminderProps;
  payment_failed: PaymentFailedProps;
  weekly_report: WeeklyReportProps;
  spend_alert: SpendAlertProps;
  cancel_failed: CancelFailedProps;
  account_deleted: AccountDeletedProps;
  activation_nudge: ActivationNudgeProps;
  deletion_warning: DeletionWarningProps;
  win_back: WinBackProps;
  new_sign_in: NewSignInProps;
};
export type TemplateName = keyof TemplateProps;

type Entry<P> = {
  subject: (p: P) => string;
  component: (p: P) => ReactElement;
  /** marketing = selling to someone who left: only sent with a postal address and an opt-out (CAN-SPAM). */
  category: "transactional" | "marketing" | "ops";
  /** Sign-up-type: never sent to disposable addresses. */
  signup?: boolean;
};

export const TEMPLATES: { [K in TemplateName]: Entry<TemplateProps[K]> } = {
  sign_in_code: { subject: () => "Your BloxReel sign-in code", component: SignInCode, category: "transactional", signup: true },
  download_link: { subject: () => "Your BloxReel download link", component: DownloadLink, category: "transactional", signup: true },
  free_video_ready: { subject: () => "Your free video is ready", component: FreeVideoReady, category: "transactional", signup: true },
  batch_ready: { subject: (p) => `${p.count} ${p.count === 1 ? "video is" : "videos are"} waiting for approval`, component: BatchReady, category: "transactional" },
  runway_low: { subject: (p) => `Your posts run out on ${p.runOutDate}`, component: RunwayLow, category: "transactional" },
  reconnect_needed: { subject: (p) => `Reconnect ${p.platform} to keep posting`, component: ReconnectNeeded, category: "transactional" },
  post_failed: { subject: (p) => `A ${p.platform} post didn't go out`, component: PostFailed, category: "transactional" },
  renewal_reminder: { subject: (p) => `Your ${p.resumes ? "paused plan starts again" : "plan renews"} on ${p.date}`, component: RenewalReminder, category: "transactional" },
  payment_failed: { subject: () => "Your payment didn't go through", component: PaymentFailed, category: "transactional" },
  weekly_report: { subject: (p) => `${p.totalViews.toLocaleString("en-US")} views this week`, component: WeeklyReport, category: "transactional" },
  spend_alert: { subject: (p) => `AI spend alert: $${p.spentUsd.toFixed(2)} of $${p.limitUsd.toFixed(2)}`, component: SpendAlert, category: "ops" },
  cancel_failed: { subject: (p) => `Cancel failed for ${p.count} deleted ${p.count === 1 ? "account" : "accounts"}`, component: CancelFailed, category: "ops" },
  account_deleted: { subject: () => "Your BloxReel account is deleted", component: AccountDeleted, category: "transactional" },
  activation_nudge: { subject: (p) => (p.step === "install" ? "Install the BloxReel desktop app" : "Make your first BloxReel video"), component: ActivationNudge, category: "transactional" },
  deletion_warning: { subject: (p) => `Free videos are deleted on ${p.deleteDate}`, component: DeletionWarning, category: "transactional" },
  win_back: { subject: () => "Your games are still here", component: WinBack, category: "marketing" },
  new_sign_in: { subject: () => "New sign-in to your BloxReel account", component: NewSignIn, category: "transactional" },
};

export const SAMPLE_PROPS: TemplateProps = {
  sign_in_code: { code: "482916" },
  download_link: { windowsUrl: "https://example.com/dl/win" },
  free_video_ready: { watchUrl: "https://example.com/v/1", upgradeUrl: "https://example.com/pricing" },
  batch_ready: { count: 5, reviewUrl: "https://example.com/review" },
  runway_low: { runOutDate: "Dec 18", makeMoreUrl: "https://example.com/make" },
  reconnect_needed: { platform: "TikTok", reconnectUrl: "https://example.com/connect" },
  post_failed: { platform: "YouTube", reason: "YouTube rejected the upload (daily limit reached).", postUrl: "https://example.com/posts/1" },
  renewal_reminder: { plan: "Starter", amount: "$29.00", date: "Jan 4", manageUrl: "https://example.com/billing", cancelUrl: "https://example.com/billing/cancel" },
  payment_failed: { updateCardUrl: "https://example.com/billing/card" },
  weekly_report: { totalViews: 12840, bestVideoTitle: "Boss fight clutch", bestVideoViews: 6120, postsThisWeek: 7, scheduledNextWeek: 7, dashboardUrl: "https://example.com/results" },
  spend_alert: { spentUsd: 41.5, limitUsd: 50, dashboardUrl: "https://example.com/ops/spend" },
  cancel_failed: { count: 2 },
  account_deleted: { signUpUrl: "https://example.com/signup" },
  activation_nudge: { step: "install", hours: 1, ctaUrl: "https://example.com/download" },
  deletion_warning: { deleteDate: "Dec 20", keepUrl: "https://example.com/app" },
  win_back: { resumeUrl: "https://example.com/app/upgrade" },
  new_sign_in: { device: "Chrome on Windows", time: "Dec 11, 14:05 UTC", secureUrl: "https://example.com/app/devices" },
};
