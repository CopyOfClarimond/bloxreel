import { PLANS, type PlanId } from "@bloxreel/shared";
import { fmtDate } from "./logic/nudges";

// The job logic passes plain facts; the email templates want display props. This is the one place that maps them,
// so a template change never touches the job logic. Unknown templates pass through unchanged.
type D = Record<string, unknown>;
const PLATFORM = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram" } as const;
const plat = (v: unknown) => PLATFORM[v as keyof typeof PLATFORM] ?? "TikTok";
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function toTemplateProps(template: string, data: D, site: string, now = Date.now()): D {
  const app = (path = "") => `${site}/app${path}`;
  switch (template) {
    case "post_failed":
      return { platform: plat(data.platform), reason: String(data.error ?? "The platform rejected the video."), postUrl: app() };
    case "reconnect_needed":
      return { platform: plat(data.platform), reconnectUrl: app("/socials") };
    case "runway_low":
      return { runOutDate: fmtDate(now + num(data.daysLeft) * 86_400_000), makeMoreUrl: app() };
    case "renewal_reminder": {
      const plan = PLANS[data.plan as PlanId];
      return {
        plan: plan?.label ?? String(data.plan ?? ""),
        amount: plan ? `$${data.interval === "year" ? plan.priceYearlyUsd : plan.priceMonthlyUsd}.00` : "",
        date: fmtDate(Date.parse(String(data.renewsAt))),
        resumes: data.resumes === true,
        manageUrl: app("/billing"),
        cancelUrl: app("/billing/cancel"),
      };
    }
    case "weekly_report":
      return {
        totalViews: num(data.views),
        bestVideoTitle: String(data.bestTitle ?? "your latest video"),
        bestVideoViews: num(data.bestViews),
        postsThisWeek: num(data.posts),
        scheduledNextWeek: num(data.scheduledNextWeek),
        dashboardUrl: app(),
      };
    case "spend_alert":
      return { spentUsd: num(data.spendUsd), limitUsd: num(data.alertUsd), stopped: data.killSwitchSet === true, dashboardUrl: `${site}/admin` };
    case "payment_failed":
      return { updateCardUrl: app("/billing") };
    case "account_deleted":
      return { signUpUrl: `${site}/signup` };
    case "activation_nudge":
      return { step: data.step, hours: data.hours, ctaUrl: app("/start") };
    case "deletion_warning":
      return { deleteDate: String(data.deleteDate), keepUrl: app("/upgrade") };
    case "win_back":
      return { resumeUrl: app() };
    case "new_sign_in":
      // The PC's name is free text, chosen by whoever asked for the link: no dots or slashes, so it cannot show up as a link.
      return { device: String(data.device ?? "a new device").replace(/[^\p{L}\p{N} '()_-]+/gu, " ").trim() || "a new device", time: String(data.time ?? ""), secureUrl: app("/devices") };
    default:
      return data;
  }
}
