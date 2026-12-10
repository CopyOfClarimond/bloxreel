import type { FormatId, Platform, PlanId, PostStatus, VideoStatus, VideoType } from "@bloxreel/shared";

export type TikTokPrivacy = "PUBLIC_TO_EVERYONE" | "MUTUAL_FOLLOW_FRIENDS" | "FOLLOWER_OF_CREATOR" | "SELF_ONLY";

export type TiktokOpts = {
  privacy: TikTokPrivacy | null;
  comments: boolean;
  duet: boolean;
  stitch: boolean;
  commercial: { on: boolean; yourBrand: boolean; branded: boolean };
};

export type PostingSettings = {
  times: string[]; // "HH:mm" in `timezone`
  perDay: number;
  timezone: string;
  /** null = never saved; the first approval offers to save it */
  tiktok: TiktokOpts | null;
};

export type Game = {
  id: string;
  name: string;
  autopilot: boolean;
  platforms: Platform[];
  settings: PostingSettings;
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
  hasAi: boolean;
  captions: Captions;
  hashtags: string[];
  tiktok?: TiktokOpts;
};

export type Post = {
  id: string;
  videoId: string;
  platform: Platform;
  slotAt: number;
  status: PostStatus;
};

export type PlatformStats = { views: number; likes: number; comments: number; shares: number; avgViewDurationS: number };

export type Stats = {
  perPlatform: Partial<Record<Platform, PlatformStats>>;
  /** daily views, oldest first, for the sparkline */
  series: number[];
};

export type Lesson = { id: string; gameId: string; title: string; detail: string; trend: "up" | "down" | "flat" };

export type Social = { platform: Platform; connected: boolean; handle?: string };

export type Account = {
  email: string;
  plan: PlanId;
  videosLeft: number;
  packVideos: number;
  periodEnd: number;
  runwayDays: number;
  devicesLinked: number;
  socials: Social[];
};

export type Device = { id: string; name: string; lastSeenAt: number; studioConnected: boolean };

export type DashboardData = {
  games: Game[];
  videos: Video[];
  posts: Post[];
  stats: Record<string, Stats>;
  lessons: Lesson[];
  account: Account;
  devices: Device[];
};
