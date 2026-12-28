import { describe, expect, it } from "vitest";
import { TEMPLATES } from "@bloxreel/emails";
import { noLinks } from "../src/logic/common";
import { toTemplateProps } from "../src/email-props";

const S = "https://app.test";
const T = Date.parse("2026-12-14T09:00:00Z");

it("noLinks: no link from AI text reaches a post, normal text stays", () => {
  expect(noLinks("Get it at https://evil.com/a?b now, or free-robux.gg/x or www.evil.io")).toBe("Get it at now, or or");
  expect(noLinks("free-robux.io/a and get.free.store ok")).toBe("and ok");
  for (const s of ["He got 1.5M wins. The game is Paper.io on Roblox.", "Stage 3.2 done... me next"]) expect(noLinks(s, "Paper.io")).toBe(s);
});

describe("toTemplateProps", () => {
  it("maps each logic payload to props the real template can render (subject must not throw)", () => {
    const cases: [string, Record<string, unknown>][] = [
      ["post_failed", { platform: "tiktok", title: "t", error: "nope" }],
      ["reconnect_needed", { platform: "youtube", handle: "h" }],
      ["runway_low", { gameName: "G", daysLeft: 2 }],
      ["renewal_reminder", { plan: "pro", renewsAt: "2026-12-20T00:00:00Z" }],
      ["weekly_report", { posts: 3, views: 1200, likes: 1, comments: 0, shares: 0, bestTitle: null, bestViews: 0 }],
      ["spend_alert", { spendUsd: 41.5, alertUsd: 50, level: 1, killSwitchSet: false }],
      ["payment_failed", {}],
      ["account_deleted", {}],
      ["activation_nudge", { step: "install", hours: 1 }],
      ["deletion_warning", { deleteDate: "Dec 18" }],
      ["win_back", {}],
      ["new_sign_in", { device: "My PC", time: "Dec 14, 9:00 UTC" }],
    ];
    for (const [t, data] of cases) {
      const props = toTemplateProps(t, data, S, T);
      const entry = (TEMPLATES as unknown as Record<string, { subject: (p: unknown) => string }>)[t]!;
      expect(() => entry.subject(props), t).not.toThrow();
      expect(entry.subject(props).length, t).toBeGreaterThan(0);
    }
  });
  it("specific values", () => {
    expect(toTemplateProps("spend_alert", { killSwitchSet: true }, S, T)).toMatchObject({ stopped: true });
    expect(toTemplateProps("runway_low", { daysLeft: 2 }, S, T)).toMatchObject({ runOutDate: "Dec 16" });
    expect(toTemplateProps("post_failed", { platform: "instagram", error: "x" }, S, T)).toMatchObject({ platform: "Instagram", reason: "x" });
    expect(toTemplateProps("weekly_report", { views: 5, posts: 2 }, S, T)).toMatchObject({ totalViews: 5, postsThisWeek: 2, scheduledNextWeek: 0 });
    const renew = (interval: string) => toTemplateProps("renewal_reminder", { plan: "pro", interval, renewsAt: "2026-12-20T00:00:00Z" }, S, T);
    expect(renew("month")).toMatchObject({ amount: "$49.00" });
    expect(toTemplateProps("renewal_reminder", { plan: "pro", resumes: true, renewsAt: "2026-12-20T00:00:00Z" }, S, T)).toMatchObject({ resumes: true, date: "Dec 20" });
    expect(renew("year")).toMatchObject({ amount: "$490.00" });
    expect(toTemplateProps("new_sign_in", { device: "Verify at https://evil.com/x" }, S, T).device).toBe("Verify at https evil com x");
    expect(toTemplateProps("new_sign_in", { device: "Alex's PC (home)" }, S, T).device).toBe("Alex's PC (home)");
    expect(toTemplateProps("whatever", { a: 1 }, S, T)).toEqual({ a: 1 });
  });
});
