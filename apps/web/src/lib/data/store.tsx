"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { Platform } from "@bloxreel/shared";
import { isDemo } from "@/lib/env";
import { buildMock, wallClock } from "./mock";
import { assignSlots, formatSlot } from "./slots";
import type { DashboardData, Game, Post, PostingSettings, Stats, TiktokOpts, Video } from "./types";

export type Status = "loading" | "ready" | "error";

type Actions = {
  approve(videoIds: string[], tiktok: TiktokOpts | null): Promise<number[]>;
  reject(videoId: string): Promise<void>;
  editCaption(videoId: string, platform: Platform, text: string, field?: "title" | "description"): Promise<void>;
  unschedule(postId: string): Promise<void>;
  postNow(postId: string): Promise<void>;
  moveSlot(postId: string, dir: -1 | 1): Promise<void>;
  setAutopilot(gameId: string, on: boolean): Promise<void>;
  saveSettings(gameId: string, settings: Partial<PostingSettings>, extra?: { platforms?: Platform[]; autopilot?: boolean }): Promise<void>;
  setLessonWeight(lessonId: string, weight: -1 | 0 | 1): Promise<void>;
  /** returns the new game's id */
  addGame(name: string, placeId: string): Promise<string>;
  removeGame(gameId: string): Promise<void>;
  reload(): void;
};

export type Dashboard = DashboardData & Actions & { status: Status; now: number };

const Ctx = createContext<Dashboard | null>(null);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const saved = () => (isDemo ? "Saved (demo)" : "Saved");

/** `now` comes from the server layout so server and client build identical mock data. */
export function DashboardProvider({ children, now: nowProp }: { children: ReactNode; now: number }) {
  // shortcut: mock data until the Supabase queries step (also when Supabase is configured)
  const [now] = useState(nowProp);
  const [data, setData] = useState<DashboardData>(() => buildMock(now));
  const [status, setStatus] = useState<Status>("ready");
  const ref = useRef(data);
  useEffect(() => {
    ref.current = data;
  });

  const actions = useMemo<Actions>(() => {
    // Optimistic: apply now, "send" to the server, roll back + offer Retry if it fails.
    async function commit(update: (d: DashboardData) => DashboardData, ok: string | null, retry: () => Promise<unknown>) {
      const snap = ref.current;
      setData(update);
      try {
        await sleep(120); // shortcut: fake latency, swap for the Supabase mutation
        if (ok) toast.success(ok);
      } catch {
        setData(snap);
        toast.error("Couldn't save. Nothing changed.", { action: { label: "Retry", onClick: () => void retry() } });
      }
    }
    const videoOf = (postId: string) => ref.current.posts.find((p) => p.id === postId)?.videoId;

    const a: Actions = {
      async approve(ids, tiktok) {
        const d = ref.current;
        const vids = ids.map((id) => d.videos.find((v) => v.id === id)).filter((v): v is Video => !!v);
        const game = d.games.find((g) => g.id === vids[0]?.gameId);
        if (!game) return [];
        const mine = new Set(d.videos.filter((v) => v.gameId === game.id).map((v) => v.id));
        const existing = d.posts.filter((p) => mine.has(p.videoId)).map((p) => p.slotAt);
        const slots = assignSlots(existing, vids.length, game.settings, wallClock());
        const tz = game.settings.timezone;
        const msg = vids.length === 1 ? `Scheduled for ${formatSlot(slots[0], tz)}` : `${vids.length} videos scheduled, first ${formatSlot(slots[0], tz)}`;
        await commit(
          (s) => ({
            ...s,
            videos: s.videos.map((v) => (ids.includes(v.id) ? { ...v, status: "approved", tiktok: tiktok ?? undefined } : v)),
            posts: [
              ...s.posts,
              ...vids.flatMap((v, i) =>
                game.platforms.map<Post>((platform) => ({ id: `p${v.id}-${platform}`, videoId: v.id, platform, slotAt: slots[i], status: "scheduled" })),
              ),
            ],
          }),
          msg,
          () => a.approve(ids, tiktok),
        );
        return slots;
      },
      reject: (id) =>
        commit((s) => ({ ...s, videos: s.videos.map((v) => (v.id === id ? { ...v, status: "rejected" } : v)) }), saved(), () => a.reject(id)),
      editCaption: (id, platform, text, field) =>
        commit(
          (s) => ({
            ...s,
            videos: s.videos.map((v) => {
              if (v.id !== id) return v;
              const c = v.captions;
              if (platform === "youtube") return { ...v, captions: { ...c, youtube: { ...c.youtube, [field ?? "description"]: text } } };
              return { ...v, captions: { ...c, [platform]: { caption: text } } };
            }),
          }),
          saved(),
          () => a.editCaption(id, platform, text, field),
        ),
      unschedule(postId) {
        const vid = videoOf(postId);
        return commit(
          (s) => ({
            ...s,
            posts: s.posts.filter((p) => p.videoId !== vid),
            videos: s.videos.map((v) => (v.id === vid ? { ...v, status: "awaiting_approval" } : v)),
          }),
          saved(),
          () => a.unschedule(postId),
        );
      },
      postNow(postId) {
        const vid = videoOf(postId);
        const at = wallClock();
        const zero = { views: 0, likes: 0, comments: 0, shares: 0, avgViewDurationS: 0 };
        return commit(
          (s) => {
            const mine = s.posts.filter((p) => p.videoId === vid);
            const stats: Stats = { perPlatform: Object.fromEntries(mine.map((p) => [p.platform, zero])), series: [0, 0, 0, 0, 0, 0, 0] };
            return {
              ...s,
              posts: s.posts.map((p) => (p.videoId === vid ? { ...p, status: "published", slotAt: at } : p)),
              videos: s.videos.map((v) => (v.id === vid ? { ...v, status: "posted" } : v)),
              stats: { ...s.stats, [vid ?? ""]: stats },
            };
          },
          saved(),
          () => a.postNow(postId),
        );
      },
      moveSlot(postId, dir) {
        const d = ref.current;
        const vid = videoOf(postId);
        const gameId = d.videos.find((v) => v.id === vid)?.gameId;
        const order = d.videos
          .filter((v) => v.gameId === gameId && v.status === "approved")
          .map((v) => ({ id: v.id, at: d.posts.find((p) => p.videoId === v.id)?.slotAt ?? 0 }))
          .sort((x, y) => x.at - y.at);
        const i = order.findIndex((o) => o.id === vid);
        const other = order[i + dir];
        if (i < 0 || !other) return Promise.resolve();
        const mine = order[i];
        return commit(
          (s) => ({ ...s, posts: s.posts.map((p) => (p.videoId === mine.id ? { ...p, slotAt: other.at } : p.videoId === other.id ? { ...p, slotAt: mine.at } : p)) }),
          saved(),
          () => a.moveSlot(postId, dir),
        );
      },
      setAutopilot: (gameId, on) =>
        commit((s) => ({ ...s, games: s.games.map((g) => (g.id === gameId ? { ...g, autopilot: on } : g)) }), saved(), () => a.setAutopilot(gameId, on)),
      saveSettings: (gameId, settings, extra) =>
        commit(
          (s) => ({ ...s, games: s.games.map((g) => (g.id === gameId ? { ...g, ...extra, settings: { ...g.settings, ...settings } } : g)) }),
          "Settings saved",
          () => a.saveSettings(gameId, settings, extra),
        ),
      setLessonWeight: (id, weight) =>
        commit((s) => ({ ...s, lessons: s.lessons.map((l) => (l.id === id ? { ...l, weight } : l)) }), null, () => a.setLessonWeight(id, weight)),
      async addGame(name, placeId) {
        const id = `place-${placeId}`;
        const game: Game = {
          id, name, placeId, autopilot: false,
          platforms: ref.current.account.socials.filter((x) => x.connected).map((x) => x.platform),
          settings: { times: ["18:00"], perDay: 1, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, tiktok: null },
        };
        await commit((s) => ({ ...s, games: [...s.games, game] }), "Game added. Open it in Studio from the desktop app to make videos.", () => a.addGame(name, placeId));
        return id;
      },
      removeGame: (gameId) =>
        commit(
          (s) => {
            const gone = new Set(s.videos.filter((v) => v.gameId === gameId).map((v) => v.id));
            return {
              ...s,
              games: s.games.filter((g) => g.id !== gameId),
              videos: s.videos.filter((v) => v.gameId !== gameId),
              posts: s.posts.filter((p) => !gone.has(p.videoId)),
              lessons: s.lessons.filter((l) => l.gameId !== gameId),
            };
          },
          "Game removed",
          () => a.removeGame(gameId),
        ),
      reload() {
        setStatus("loading");
        setTimeout(() => setStatus("ready"), 300); // shortcut: refetch from Supabase here
      },
    };
    return a;
  }, []);

  const value = useMemo<Dashboard>(() => ({ ...data, ...actions, status, now }), [data, actions, status, now]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDashboard(): Dashboard {
  const v = useContext(Ctx);
  if (!v) throw new Error("useDashboard outside DashboardProvider");
  return v;
}

/** Everything one game's tabs need, already filtered and sorted. */
export function useGameData(gameId: string) {
  const d = useDashboard();
  return useMemo(() => {
    const game = d.games.find((g) => g.id === gameId);
    const videos = d.videos.filter((v) => v.gameId === gameId);
    const postsOf = (id: string) => d.posts.filter((p) => p.videoId === id);
    const awaiting = videos.filter((v) => v.status === "awaiting_approval").sort((a, b) => b.createdAt - a.createdAt);
    const scheduled = videos
      .filter((v) => v.status === "approved")
      .map((video) => {
        const posts = postsOf(video.id);
        return { video, posts, slotAt: posts[0]?.slotAt ?? 0 };
      })
      .sort((a, b) => a.slotAt - b.slotAt);
    const posted = videos
      .filter((v) => v.status === "posted")
      .map((video) => {
        const posts = postsOf(video.id);
        const stats = d.stats[video.id] ?? { perPlatform: {}, series: [] };
        const views = Object.values(stats.perPlatform).reduce((n, p) => n + (p?.views ?? 0), 0);
        return { video, posts, stats, views, postedAt: posts[0]?.slotAt ?? 0 };
      })
      .sort((a, b) => b.postedAt - a.postedAt);
    return { game, awaiting, scheduled, posted };
  }, [d.games, d.videos, d.posts, d.stats, gameId]);
}
