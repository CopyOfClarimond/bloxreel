import { FORMAT_IDS, VIDEO_TYPES, type FormatId, type Platform } from "@bloxreel/shared";
import { assignSlots } from "@bloxreel/shared";
import type { DashboardData, Game, PlatformStats, Post, Stats, Video } from "./types";

const DAY = 86_400_000;

/** Noon today (UTC), so the same calendar day in any Americas or Europe zone. Server and client agree on it, so mock data hydrates cleanly. */
export const dayAnchor = () => Math.floor(Date.now() / DAY) * DAY + DAY / 2;

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HOOKS: Record<string, string[]> = {
  "pet-hatch": [
    "I hatched the rarest pet in 3 tries", "Spent 1,000,000 gems on eggs", "POV: you hatch a legendary",
    "Noob vs maxed pet team", "Can I hatch every egg today", "This secret egg room is real",
    "Rainbow or shiny, which wins", "Hatch fail then a miracle", "My pet is worth 5 billion",
    "Why nobody finds this egg", "Tiny pet, giant payout", "Last egg of the day",
    "Opening 100 eggs live", "The luckiest hatch ever", "Pets that carry the whole game",
    "I traded one pet for everything", "Rate every egg tier", "Glitch hatch caught on video",
    "Day one vs day thirty", "Never open this egg", "My best pet so far",
  ],
  "banana-obby": ["Beating the banana obby fast", "The cruelest jump ever", "One banana vs 100 stages", "Clutch at the last stage"],
};

const GAME_NAMES = ["Pet Hatch Simulator", "Obby but You're a Banana"];

function makeVideo(id: string, gameId: string, status: Video["status"], rnd: () => number, createdAt: number, hook: string): Video {
  const game = GAME_NAMES[gameId === "pet-hatch" ? 0 : 1];
  const tag = game.toLowerCase().replace(/[^a-z]/g, "");
  return {
    id,
    gameId,
    type: VIDEO_TYPES[Math.floor(rnd() * 2)],
    status,
    hookText: hook,
    format: FORMAT_IDS[Math.floor(rnd() * FORMAT_IDS.length)] as FormatId,
    createdAt,
    durationS: 18 + Math.floor(rnd() * 28),
    captions: {
      youtube: { title: hook, description: `${hook}!\n\nThe game is ${game} on Roblox.` },
      tiktok: { caption: `${hook} #roblox #${tag}` },
      instagram: { caption: `${hook}\nThe game is ${game} on Roblox.\n#roblox #${tag}` },
    },
    hashtags: ["#roblox", `#${tag}`, "#fyp", "#robloxedit"], isTrial: false, hasPreview: false,
  };
}

/** Steady loss with one sharper drop at `dropS`. */
function mockRetention(lengthS: number, dropS: number): Pick<PlatformStats, "retention" | "drops"> {
  return {
    retention: Array.from({ length: lengthS + 1 }, (_, s) => ({ s, pct: Math.round(100 * Math.exp(-s * 0.03) * (s <= dropS ? 1 : s === dropS + 1 ? 0.85 : 0.72)) })),
    drops: [{ fromS: dropS, toS: dropS + 2, lostPct: 32, usualPct: 9, onScreen: "line 2 'So he tries running' (attempt), shot 3", cause: 'the "attempt" line' }],
  };
}

const GAMES: Game[] = [
  {
    id: "pet-hatch", name: "Pet Hatch Simulator", autopilot: false, platforms: ["youtube", "tiktok"],
    settings: { times: ["12:00", "18:00"], perDay: 2, timezone: "America/New_York", tiktok: null, socialSet: 1 },
  },
  {
    id: "banana-obby", name: "Obby but You're a Banana", autopilot: true, platforms: ["youtube", "tiktok"],
    settings: {
      times: ["19:00"], perDay: 1, timezone: "America/New_York", socialSet: 1,
      tiktok: { privacy: "PUBLIC_TO_EVERYONE", comments: true, duet: false, stitch: false, commercial: { on: false, yourBrand: false, branded: false } },
    },
  },
];

export function buildMock(now: number): DashboardData {
  const rnd = mulberry32(20261211);
  const videos: Video[] = [];
  const posts: Post[] = [];
  const stats: Record<string, Stats> = {};
  const hooks = { "pet-hatch": [...HOOKS["pet-hatch"]], "banana-obby": [...HOOKS["banana-obby"]] };
  const nextHook = (g: "pet-hatch" | "banana-obby") => hooks[g].shift() ?? "Another great run";
  let n = 0;
  const add = (g: "pet-hatch" | "banana-obby", status: Video["status"], ageH: number) => {
    const v = makeVideo(`v${++n}`, g, status, rnd, now - ageH * 3_600_000, nextHook(g));
    videos.push(v);
    return v;
  };

  for (let i = 0; i < 8; i++) add("pet-hatch", "awaiting_approval", 2 + i);
  for (let i = 0; i < 3; i++) add("banana-obby", "awaiting_approval", 3 + i);

  // 10 scheduled: 7 + 3, slots from the real slot logic
  const sched: ["pet-hatch" | "banana-obby", number][] = [["pet-hatch", 7], ["banana-obby", 3]];
  for (const [g, count] of sched) {
    const game = GAMES.find((x) => x.id === g)!;
    const slots = assignSlots([], count, game.settings, now);
    slots.forEach((slotAt, i) => {
      const v = add(g, "approved", 30 + i);
      for (const platform of game.platforms) posts.push({ id: `p${v.id}-${platform}`, videoId: v.id, platform, slotAt, status: "scheduled" });
    });
  }

  // 12 posted: 9 + 3, over the last 10 days
  for (let i = 0; i < 12; i++) {
    const g = i < 9 ? "pet-hatch" : "banana-obby";
    const game = GAMES.find((x) => x.id === g)!;
    const v = add(g, "posted", 60 + i * 20);
    const slotAt = now - (i * 1.2 + 0.4) * DAY; // spreads posts over two weeks so 'this week vs last week' has both
    const base = 400 + Math.floor(rnd() * rnd() * 60_000);
    const perPlatform: Stats["perPlatform"] = {};
    for (const platform of game.platforms as Platform[]) {
      posts.push({ id: `p${v.id}-${platform}`, videoId: v.id, platform, slotAt, status: "published" });
      const views = Math.round(base * (platform === "tiktok" ? 1.4 : 0.7) * (0.7 + rnd() * 0.6));
      perPlatform[platform] = {
        views,
        likes: Math.round(views * (0.05 + rnd() * 0.08)),
        comments: Math.round(views * (0.002 + rnd() * 0.004)),
        shares: Math.round(views * (0.004 + rnd() * 0.01)),
        avgViewDurationS: Math.round((8 + rnd() * 14) * 10) / 10,
        // The demo shows every state: a curve, only an average, and nothing yet.
        ...(platform === "youtube" ? mockRetention(v.durationS, 6 + (i % 4)) : {}),
      };
      if (platform === "tiktok" && i === 0) perPlatform[platform].avgViewDurationS = 0;
    }
    const total = Object.values(perPlatform).reduce((a, p) => a + p.views, 0);
    const w = Array.from({ length: 7 }, (_, k) => (k + 1) ** 1.6 * (0.6 + rnd()));
    const sum = w.reduce((a, b) => a + b, 0);
    stats[v.id] = { perPlatform, series: w.map((x) => Math.round((x / sum) * total)) };
  }

  // One free video that can be changed, so the demo shows "make it again, but...".
  videos.push({ ...makeVideo(`v${++n}`, "banana-obby", "ready", rnd, now - 3_600_000, "The banana that would not give up"), isTrial: true, hasPreview: true });

  return {
    games: GAMES.map((g) => ({ ...g, settings: { ...g.settings, times: [...g.settings.times] } })),
    videos,
    posts,
    stats,
    lessons: [
      { id: "l1", gameId: "pet-hatch", title: "Rarity reveals get 2.3x more views than upgrades", detail: "Videos that open on the egg opening beat walking shots.", trend: "up", videos: 14, confidence: 0.85, experiment: "Open on the rarest hatch", weight: 0 },
      { id: "l2", gameId: "pet-hatch", title: "6 PM posts reach about 40% more people than noon", detail: "Evening posts reach more viewers on TikTok.", trend: "up", videos: 9, confidence: 0.6, experiment: "Move noon posts to 6 PM", weight: 0 },
      { id: "l3", gameId: "pet-hatch", title: "Clips over 40 seconds lose most viewers early", detail: "People leave before the payoff.", trend: "down", videos: 11, confidence: 0.7, experiment: "Keep clips under 30 seconds", weight: 0 },
      { id: "l4", gameId: "pet-hatch", title: "A question in the caption lifts comments, not views", detail: "Views stay flat.", trend: "flat", videos: 6, confidence: 0.35, experiment: "End captions with a question", weight: 0 },
    ],
    account: {
      id: "demo",
      email: "dev@petsim.example",
      plan: "cheap",
      videosLeft: 18,
      freeVideos: 2,
      packVideos: 0,
      runwayDays: 6,
      devicesLinked: 1,
      socials: [
        { platform: "youtube", set: 1, connected: true, handle: "@PetSimDev" },
        { platform: "tiktok", set: 1, connected: true, handle: "@petsimdev" },
        { platform: "instagram", set: 1, connected: false },
      ],
    },
    notes: [{ id: "n1", text: "Bigger captions and less game sound" }],
    devices: [{ id: "d1", name: "Gaming PC", lastSeenAt: now - 3_600_000, studioConnected: false }],
  };
}
export const wallClock = () => Date.now(); // event handlers only; keeps Date.now out of component bodies for the purity lint
