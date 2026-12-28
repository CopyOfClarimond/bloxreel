"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { Platform } from "@bloxreel/shared";
import { isDemo } from "@/lib/env";
import { createBrowserSupabase } from "@/lib/supabase/client";
import { cacheKey, clearDashCache } from "./cache";
import { buildMock, wallClock } from "./mock";
import {
  addGameAction, approveVideosAction, editCaptionAction, fetchDashboard, rejectVideoAction, removeGameAction, removeNoteAction,
  saveSettingsAction, setLessonWeightAction, setSlotsAction, unscheduleAction,
} from "./server";
import { assignSlots, formatSlot } from "@bloxreel/shared";
import type { DashboardData, Game, Post, PostingSettings, Stats, TiktokOpts, Video } from "./types";

export type Status = "loading" | "ready" | "error";

type Actions = {
  approve(videoIds: string[], tiktok: TiktokOpts | null): Promise<number[]>;
  reject(videoId: string): Promise<void>;
  editCaption(videoId: string, platform: Platform, text: string, field?: "title" | "description"): Promise<void>;
  unschedule(postId: string): Promise<void>;
  postNow(postId: string): Promise<void>;
  moveSlot(postId: string, dir: -1 | 1): Promise<void>;
  /** true on success, false when rolled back (error toast already shown) */
  setAutopilot(gameId: string, on: boolean): Promise<boolean>;
  saveSettings(gameId: string, settings: Partial<PostingSettings>, extra?: { platforms?: Platform[]; autopilot?: boolean }): Promise<void>;
  setLessonWeight(lessonId: string, weight: -1 | 0 | 1): Promise<void>;
  /** returns the new game's id */
  addGame(name: string, placeId: string): Promise<string>;
  removeGame(gameId: string): Promise<void>;
  /** "Make it again, but...": null when the new version is on its way, else the sentence to show. */
  revise(videoId: string, wish: string): Promise<string | null>;
  removeNote(noteId: string): Promise<void>;
  /** quiet = refresh in the background without the loading skeleton. */
  reload(quiet?: boolean): void;
};

export type Dashboard = DashboardData & Actions & { status: Status; now: number };

const Ctx = createContext<Dashboard | null>(null);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Out = { ok: true; notice?: string } | { ok: false; error: string };
const empty = (): DashboardData => ({
  games: [], videos: [], posts: [], stats: {}, lessons: [], devices: [],
  account: { id: "", email: "", plan: null, videosLeft: 0, freeVideos: 0, packVideos: 0, runwayDays: 0, devicesLinked: 0, socials: [] },
});
const saved = () => (isDemo ? "Saved (demo)" : "Saved");

/** `now` comes from the server layout so server and client build identical mock data. */
export function DashboardProvider({ children, now: nowProp }: { children: ReactNode; now: number }) {
  const [now] = useState(nowProp);
  // Demo (no Supabase keys): sample data. Real: empty until the first fetch, so server and client markup match.
  const [data, setData] = useState<DashboardData>(() => (isDemo ? buildMock(now) : empty()));
  const [status, setStatus] = useState<Status>(isDemo ? "ready" : "loading");
  const ref = useRef(data);
  useEffect(() => {
    ref.current = data;
  });

  const have = useRef<"nothing" | "cached" | "fresh">("nothing");
  const load = useRef(async (quiet: boolean): Promise<void> => {
    if (isDemo) return;
    if (!quiet) setStatus("loading");
    const d = await fetchDashboard().catch(() => undefined);
    if (d) {
      have.current = "fresh";
      setData(d);
      setStatus("ready");
      try {
        clearDashCache();
        localStorage.setItem(cacheKey(d.account.id), JSON.stringify(d));
      } catch {
        // storage full or blocked: the next visit just starts without the cached copy
      }
      return;
    }
    if (quiet) return;
    // null = the session ended, which the saved copy can't fix. A lost connection can live with it.
    if (d === null || have.current === "nothing") return setStatus("error");
    setStatus("ready");
    toast.error("Couldn't refresh. This is your last saved data.", { action: { label: "Retry", onClick: () => void load.current(false) } });
  });
  useEffect(() => {
    if (isDemo) return;
    // The signed-in user's cached copy paints first, then the fetch replaces it.
    void createBrowserSupabase()?.auth.getSession().then(({ data: { session } }) => {
      const raw = session && have.current !== "fresh" && localStorage.getItem(cacheKey(session.user.id));
      if (!raw) return;
      setData(JSON.parse(raw) as DashboardData);
      have.current = "cached";
    }).catch(() => {}); // broken copy or blocked storage: wait for the fetch
    void load.current(false);
  }, []);

  const actions = useMemo<Actions>(() => {
    // Optimistic: apply now, "send" to the server, roll back + offer Retry if it fails.
    async function commit(...args: Parameters<typeof commitOk>): Promise<void> {
      await commitOk(...args);
    }
    async function commitOk(update: (d: DashboardData) => DashboardData, ok: string | null, retry: () => Promise<unknown>, send?: () => Promise<Out>): Promise<boolean> {
      const snap = ref.current;
      setData(update);
      try {
        if (isDemo || !send) await sleep(120);
        else {
          const r = await send();
          if (!r.ok) {
            setData(snap);
            toast.error(r.error, { action: { label: "Retry", onClick: () => void retry() } });
            void load.current(true); // refused = this tab is out of date
            return false;
          }
          void load.current(true); // swap optimistic ids for the real rows
          if (r.notice) toast(r.notice);
        }
        if (ok) toast.success(ok);
        return true;
      } catch {
        setData(snap);
        toast.error("Couldn't save. Nothing changed.", { action: { label: "Retry", onClick: () => void retry() } });
        return false;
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
        const done = await commitOk(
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
          () => approveVideosAction({ videoIds: vids.map((v) => v.id), tiktok }),
        );
        return done ? slots : [];
      },
      reject: (id) =>
        commit((s) => ({ ...s, videos: s.videos.map((v) => (v.id === id ? { ...v, status: "rejected" } : v)) }), saved(), () => a.reject(id), () => rejectVideoAction(id)),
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
          () => editCaptionAction({ videoId: id, platform, text, field }),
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
          () => unscheduleAction(vid ?? ""),
        );
      },
      postNow(postId) {
        const vid = videoOf(postId);
        const at = wallClock();
        const zero = { views: 0, likes: 0, comments: 0, shares: 0, avgViewDurationS: 0 };
        return commit(
          (s) => {
            // Real mode: the dispatcher publishes it within a minute; until then it stays scheduled, due now.
            if (!isDemo) return { ...s, posts: s.posts.map((p) => (p.videoId === vid ? { ...p, slotAt: at } : p)) };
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
          () => setSlotsAction([{ videoId: vid ?? "", slotAt: at }]),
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
          () => setSlotsAction([{ videoId: mine.id, slotAt: other.at }, { videoId: other.id, slotAt: mine.at }]),
        );
      },
      setAutopilot: (gameId, on) =>
        commitOk((s) => ({ ...s, games: s.games.map((g) => (g.id === gameId ? { ...g, autopilot: on } : g)) }), null, () => a.setAutopilot(gameId, on), () => saveSettingsAction({ gameId, settings: {}, autopilot: on })),
      saveSettings: (gameId, settings, extra) =>
        commit(
          (s) => ({ ...s, games: s.games.map((g) => (g.id === gameId ? { ...g, ...extra, settings: { ...g.settings, ...settings } } : g)) }),
          "Settings saved",
          () => a.saveSettings(gameId, settings, extra),
          () => saveSettingsAction({ gameId, settings, platforms: extra?.platforms, autopilot: extra?.autopilot }),
        ),
      setLessonWeight: (id, weight) =>
        commit((s) => ({ ...s, lessons: s.lessons.map((l) => (l.id === id ? { ...l, weight } : l)) }), null, () => a.setLessonWeight(id, weight), () => setLessonWeightAction({ lessonId: id, weight })),
      async addGame(name, placeId) {
        let id = `place-${placeId}`;
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (!isDemo) {
          const r = await addGameAction({ name, placeId, timezone });
          if (!r.ok) {
            toast.error(r.error);
            throw new Error(r.error);
          }
          id = r.id;
        }
        const game: Game = {
          id, name, placeId, autopilot: false,
          platforms: ref.current.account.socials.filter((x) => x.connected && x.set === 1).map((x) => x.platform),
          settings: { times: ["18:00"], perDay: 1, timezone, tiktok: null, socialSet: 1 },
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
          () => removeGameAction(gameId),
        ),
      async revise(videoId, wish) {
        if (isDemo) {
          await sleep(300);
          const old = ref.current.videos.find((v) => v.id === videoId);
          if (!old) return "Video not found.";
          if (ref.current.videos.some((v) => v.parentId === videoId)) return "A new version of this video is already there.";
          const id = `${videoId}+`;
          setData((s) => ({
            ...s,
            videos: [...s.videos, { ...old, id, parentId: videoId, status: "validating", createdAt: wallClock() }],
            notes: [{ id: `n-${id}`, text: wish }, ...(s.notes ?? [])],
            account: old.isTrial ? { ...s.account, freeVideos: Math.max(0, s.account.freeVideos - 1) } : s.account,
          }));
          setTimeout(() => setData((s) => ({
            ...s,
            videos: s.videos.map((v) => (v.id === id ? { ...v, status: old.isTrial ? "ready" : "awaiting_approval" } : v.id === videoId && !old.isTrial ? { ...v, status: "rejected" } : v)),
          })), 4000);
          return null;
        }
        const r = await fetch("/api/videos/revise", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ videoId, wish }) }).catch(() => null);
        if (r?.ok) {
          await load.current(true);
          return null;
        }
        if (r?.status === 409) void load.current(true); // this tab is out of date
        const body = (await r?.json().catch(() => null)) as { error?: string } | null;
        return body?.error ?? "Couldn't reach the server. Your text is still here, so try again.";
      },
      removeNote: (noteId) =>
        commit((s) => ({ ...s, notes: s.notes?.filter((n) => n.id !== noteId) }), null, () => a.removeNote(noteId), () => removeNoteAction(noteId)),
      reload(quiet = false) {
        if (!isDemo) return void load.current(quiet);
        if (quiet) return;
        setStatus("loading");
        setTimeout(() => setStatus("ready"), 300);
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
