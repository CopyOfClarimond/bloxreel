import { PLANS, type PlanId } from "@bloxreel/shared";
// Deterministic demo data: seeded PRNG, fixed "today", no Math.random.
export type Plan = PlanId | "none";
export type Status = "active" | "past_due" | "blocked";
export type Platform = "TikTok" | "YouTube Shorts" | "Instagram Reels";
export type KillState = "off" | "batches" | "signups" | "all";

export type AdminUserRow = {
  id: string;
  email: string;
  plan: Plan;
  videos: number;
  spend: number;
  status: Status;
  joined: string; // ISO date
  strikes: number;
};
export type FailedPost = { id: string; platform: Platform; user: string; error: string; time: string };

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const NOW = Date.UTC(2026, 11, 11, 12, 0, 0);
const DAY = 86_400_000;
const r = rng(20261211);
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];

const names = ["blox", "pixel", "noob", "obby", "tycoon", "sim", "dash", "pogo", "nova", "kiwi", "luna", "zed", "milo", "ruby"];
const doms = ["gmail.com", "outlook.com", "proton.me", "icloud.com"];

export const mockUsers: AdminUserRow[] = Array.from({ length: 40 }, (_, i) => {
  const plan: Plan = pick(["cheap", "cheap", "pro", "studio", "none"] as const);
  const status: Status = r() < 0.1 ? "blocked" : r() < 0.15 ? "past_due" : "active";
  const videos = plan === "none" ? Math.floor(r() * 4) : Math.floor(r() * PLANS[plan].videosPerMonth);
  return {
    id: `u${i + 1}`,
    email: `${pick(names)}${Math.floor(r() * 900 + 100)}@${pick(doms)}`,
    plan,
    videos,
    spend: Math.round(videos * 0.09 * (0.7 + r() * 0.6) * 100) / 100,
    status,
    joined: new Date(NOW - Math.floor(r() * 120) * DAY).toISOString().slice(0, 10),
    strikes: r() < 0.15 ? Math.ceil(r() * 3) : 0,
  };
});

export const mockSpendByHour: number[] = Array.from({ length: 24 }, (_, h) =>
  Math.round((h < 6 ? r() * 0.8 : r() * 3.2 + (h > 13 && h < 20 ? 1.5 : 0)) * 100) / 100,
);
export const SPEND_ALERT = 50;
export const mockVideosToday = 37;

const errs = ["Token expired", "Upload rejected: duration over limit", "Rate limited by platform", "Account disconnected", "Processing timed out"];
const plats: Platform[] = ["TikTok", "YouTube Shorts", "Instagram Reels"];
export const mockFailedPosts: FailedPost[] = Array.from({ length: 10 }, (_, i) => ({
  id: `p${i + 1}`,
  platform: pick(plats),
  user: pick(mockUsers).email,
  error: pick(errs),
  time: new Date(NOW - (i * 97 + 12) * 60_000).toISOString(),
}));

export const mockReviews = [
  { name: "TikTok audit", status: "In review" },
  { name: "Google verification", status: "Not started" },
  { name: "Meta App Review", status: "Not started" },
  { name: "Paddle seller check", status: "Not started" },
] as const;

export const mockKill: KillState = "off";
export const PLAN_PRICE: Record<Plan, number> = { cheap: PLANS.cheap.priceMonthlyUsd, pro: PLANS.pro.priceMonthlyUsd, studio: PLANS.studio.priceMonthlyUsd, none: 0 };
export const planLabel = (p: Plan) => (p === "none" ? "-" : PLANS[p].label);
export const fmtTime = (iso: string) => iso.slice(0, 16).replace("T", " ") + " UTC";
