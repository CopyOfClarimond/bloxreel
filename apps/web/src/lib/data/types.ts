import type { FormatId, Platform, PlanId, PostStatus, SocialSet, TIKTOK_PRIVACY, VideoStatus, VideoType } from "@bloxreel/shared";

export type TikTokPrivacy = (typeof TIKTOK_PRIVACY)[number];

export type TiktokOpts = {
  privacy: TikTokPrivacy | null;
  comments: boolean;
  duet: boolean;
  stitch: boolean;
  commercial: { on: boolean; yourBrand: boolean; branded: boolean };
};

export type ContentSettings = {
  music: "hype" | "chill" | "funny" | "epic";
  captionStyle: "bold" | "clean";
  /** a short animated title in front of videos (paid plans). Off unless switched on. */
  introTemplate: boolean;
  /** topics the edit must not touch, max 300 chars */
  avoid: string;
  /** Studio: "tell it what to make next", max 300 chars. The server keeps what the AI read from it beside this. */
  ownIdea?: string;
};

export type PostingSettings = {
  times: string[]; // "HH:mm" in `timezone`
  perDay: number;
  timezone: string;
  /** null = never saved; the first approval offers to save it */
  tiktok: TiktokOpts | null;
  /** which accounts this game posts to; set 2 needs Studio */
  socialSet: SocialSet;
  /** undefined = defaults */
  content?: Partial<ContentSettings>;
};

export type Game = {
  id: string;
  name: string;
  autopilot: boolean;
  platforms: Platform[];
  settings: PostingSettings;
  /** Roblox place id, set for games added in the dashboard */
  placeId?: string;
};

export type Captions = {
  youtube: { title: string; description: string };
  tiktok: { caption: string };
  instagram: { caption: string };
};

export type Video = {
  id: string;
  gameId: string;
  type: VideoType;
  status: VideoStatus;
  hookText: string;
  format: FormatId;
  createdAt: number;
  durationS: number;
  captions: Captions;
  hashtags: string[];
  /** a free video: only its watermarked preview can be watched and downloaded */
  isTrial: boolean;
  /** the version this one replaces ("make it again, but...") */
  parentId?: string;
  /** getPreviewUrlAction(id) has something to play */
  hasPreview: boolean;
  tiktok?: TiktokOpts;
};

export type Post = {
  id: string;
  videoId: string;
  platform: Platform;
  slotAt: number;
  status: PostStatus;
};

/** Where viewers left, worst first. Written by the study job (packages/jobs/src/logic/learn.ts, Drop). */
export type Drop = { fromS: number; toS: number; lostPct: number; usualPct: number | null; onScreen: string; cause: string };

export type PlatformStats = {
  views: number; likes: number; comments: number; shares: number;
  /** 0 = the platform did not say */
  avgViewDurationS: number;
  /** percent of viewers still watching at each second; replays can pass 100 */
  retention?: { s: number; pct: number }[];
  /** undefined = not studied yet, [] = nobody left more than usual */
  drops?: Drop[];
};

export type Stats = {
  perPlatform: Partial<Record<Platform, PlatformStats>>;
  /** daily views, oldest first, for the sparkline */
  series: number[];
};

export type Lesson = {
  id: string;
  gameId: string;
  /** the plain-sentence lesson */
  title: string;
  detail: string;
  trend: "up" | "down" | "flat";
  /** number of videos the lesson is based on */
  videos: number;
  /** 0..1 */
  confidence: number;
  /** what the next batch tries because of it */
  experiment: string;
  /** owner steer: -1 use less, 0 neutral, 1 use more */
  weight: -1 | 0 | 1;
};

/** One entry per platform and set. */
export type Social = { platform: Platform; set: SocialSet; connected: boolean; handle?: string };

export type Account = {
  id: string;
  email: string;
  /** null = no running subscription */
  plan: PlanId | null;
  /** free ones included, also before the first is filmed */
  videosLeft: number;
  freeVideos: number;
  packVideos: number;
  runwayDays: number;
  devicesLinked: number;
  socials: Social[];
};

export type Device = { id: string; name: string; lastSeenAt: number; studioConnected: boolean };

/** What the user asked to change, remembered for the next videos. */
export type TasteNote = { id: string; text: string };

export type DashboardData = {
  notes?: TasteNote[];
  games: Game[];
  videos: Video[];
  posts: Post[];
  stats: Record<string, Stats>;
  lessons: Lesson[];
  account: Account;
  devices: Device[];
};
