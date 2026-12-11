"use server";

import { z } from "zod";
import { PLATFORMS, type FormatId, type Platform } from "@bloxreel/shared";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import type { Captions, DashboardData, Game, Lesson, Post, Stats, Video } from "./types";

// Real-mode data layer. Reads use the signed-in user's session (RLS). Writes use the service role
// because `authenticated` has no write grants; every write is scoped by the verified user id.

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0);
const iso = (t: number) => new Date(t).toISOString();

async function who() {
  const sb = await createServerSupabase();
  const { data } = (await sb?.auth.getUser()) ?? { data: { user: null } };
  const db = createAdminSupabase();
  if (!sb || !data.user || !db) return null;
  return { sb, db, id: data.user.id };
}

/** null = not signed in or Supabase not configured. */
export async function fetchDashboard(): Promise<DashboardData | null> {
  const c = await who();
  if (!c) return null;
  const { sb, db, id } = c;
  const [games, settings, lessons, videos, posts, stats, profile, subs, devices, socials, bal] = await Promise.all([
    sb.from("games").select("*").order("created_at"),
    sb.from("game_post_settings").select("*"),
    sb.from("lessons").select("*").is("retired_at", null).order("created_at", { ascending: false }).limit(100),
    sb.from("videos").select("*").order("created_at", { ascending: false }).limit(300),
    sb.from("posts").select("*").limit(1500),
    sb.from("post_stats").select("*").limit(1500),
    sb.from("profiles").select("email").eq("id", id).maybeSingle(),
    sb.from("subscriptions").select("*").in("status", ["active", "past_due", "paused"]).order("updated_at", { ascending: false }).limit(1),
    sb.from("devices").select("id,name,last_seen_at").is("revoked_at", null),
    sb.from("social_accounts").select("platform,handle,status"),
    db.rpc("credit_balance", { p_user: id }),
  ]);
  const err = [games, settings, lessons, videos, posts, stats, profile, subs, devices, socials].find((r) => r.error);
  if (err) throw new Error(err.error!.message);

  const setOf = new Map<string, Row>((settings.data ?? []).map((s: Row) => [s.game_id, s]));
  const gameList: Game[] = (games.data ?? []).map((g: Row) => {
    const s = setOf.get(g.id) ?? {};
    return {
      id: g.id,
      name: g.name,
      placeId: g.place_id ? String(g.place_id) : undefined,
      autopilot: !!s.autopilot,
      platforms: (s.platforms ?? PLATFORMS) as Platform[],
      settings: {
        times: s.times ?? ["18:00"], perDay: s.per_day ?? 1, timezone: s.timezone ?? "UTC", tiktok: s.tiktok ?? null,
        content: g.profile?.contentSettings,
      },
    };
  });

  const postRows = (posts.data ?? []) as Row[];
  const byVideo = new Map<string, Row[]>();
  for (const p of postRows) byVideo.set(p.video_id, [...(byVideo.get(p.video_id) ?? []), p]);

  const videoList: Video[] = (videos.data ?? []).map((v: Row) => {
    const mine = byVideo.get(v.id) ?? [];
    const of = (pl: Platform) => mine.find((p) => p.platform === pl);
    const hook: string = v.recipe?.hookText ?? "";
    const captions: Captions = {
      youtube: { title: of("youtube")?.title ?? hook, description: of("youtube")?.caption ?? "" },
      tiktok: { caption: of("tiktok")?.caption ?? hook },
      instagram: { caption: of("instagram")?.caption ?? hook },
    };
    const tt = of("tiktok")?.platform_opts;
    return {
      id: v.id, gameId: v.game_id, type: v.type, status: v.status, hookText: hook,
      format: (v.recipe?.format ?? "payoff-first") as FormatId,
      createdAt: ms(v.created_at), durationS: v.duration_s ?? 0, hasAi: !!v.has_ai, captions,
      hashtags: mine[0]?.hashtags ?? [], tiktok: tt && Object.keys(tt).length ? tt : undefined,
    };
  });

  const postList: Post[] = postRows
    .filter((p) => p.status !== "draft" && p.status !== "cancelled")
    .map((p) => ({ id: p.id, videoId: p.video_id, platform: p.platform, slotAt: ms(p.slot_at), status: p.status }));

  // Latest checkpoint per post; the series is cumulative views at 24h / 72h / 7d.
  const rank = { "24h": 0, "72h": 1, "7d": 2 } as const;
  const statByVideo: Record<string, Stats> = {};
  const postById = new Map(postRows.map((p) => [p.id, p]));
  const latest = new Map<string, Row>();
  for (const s of (stats.data ?? []) as Row[]) {
    const cur = latest.get(s.post_id);
    if (!cur || rank[s.checkpoint as keyof typeof rank] > rank[cur.checkpoint as keyof typeof rank]) latest.set(s.post_id, s);
  }
  for (const s of (stats.data ?? []) as Row[]) {
    const p = postById.get(s.post_id);
    if (!p) continue;
    const st = (statByVideo[p.video_id] ??= { perPlatform: {}, series: [0, 0, 0] });
    st.series[rank[s.checkpoint as keyof typeof rank]] += s.metrics?.views ?? 0;
    if (latest.get(s.post_id) === s) {
      const m = s.metrics ?? {};
      st.perPlatform[p.platform as Platform] = {
        views: m.views ?? 0, likes: m.likes ?? 0, comments: m.comments ?? 0, shares: m.shares ?? 0, avgViewDurationS: m.avgViewDurationS ?? 0,
      };
    }
  }

  const lessonList: Lesson[] = (lessons.data ?? []).map((l: Row) => {
    const ev = Array.isArray(l.evidence) ? l.evidence : [];
    return {
      id: l.id, gameId: l.game_id, title: l.text, detail: `Based on ${ev.length} videos.`, trend: "flat", videos: ev.length,
      confidence: l.confidence, experiment: "", weight: 0, // shortcut: no weight/trend columns yet; weight is kept in localStorage by the store
    };
  });

  const buckets = (bal.data ?? []) as { bucket: string; remaining: number }[];
  const sum = (f: (b: string) => boolean) => buckets.filter((b) => f(b.bucket)).reduce((n, b) => n + b.remaining, 0);
  const videosLeft = sum((b) => b !== "pack");
  const packVideos = sum((b) => b === "pack");
  const perDay = Math.max(1, gameList.reduce((n, g) => n + g.settings.perDay, 0));
  const sub = subs.data?.[0] as Row | undefined;
  const handles = new Map((socials.data ?? []).map((s: Row) => [s.platform, s]));

  return {
    games: gameList, videos: videoList, posts: postList, stats: statByVideo, lessons: lessonList,
    account: {
      email: profile.data?.email ?? "",
      plan: (sub?.plan ?? "cheap") as "cheap" | "pro",
      videosLeft, packVideos, periodEnd: ms(sub?.current_period_end),
      runwayDays: Math.floor((videosLeft + packVideos) / perDay),
      devicesLinked: (devices.data ?? []).length,
      socials: PLATFORMS.map((platform) => {
        const s = handles.get(platform) as Row | undefined;
        return { platform, connected: s?.status === "active", handle: s?.handle ?? undefined };
      }),
    },
    devices: (devices.data ?? []).map((d: Row) => ({ id: d.id, name: d.name, lastSeenAt: ms(d.last_seen_at), studioConnected: false })),
  };
}

type Out = { ok: true } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const uuid = z.string().uuid();
const platform = z.enum(PLATFORMS);

// Throws inside `step` become a generic error so no DB text reaches the client.
async function act(step: (c: NonNullable<Awaited<ReturnType<typeof who>>>) => Promise<string | null>): Promise<Out> {
  try {
    const c = await who();
    if (!c) return fail("Sign in again");
    const e = await step(c);
    return e ? fail(e) : { ok: true };
  } catch {
    return fail("Couldn't save");
  }
}

export async function approveVideosAction(input: unknown): Promise<Out> {
  const p = z.object({
    items: z.array(z.object({ videoId: uuid, slotAt: z.number().int() })).min(1).max(14),
    tiktok: z.record(z.string(), z.unknown()).nullable(),
  }).safeParse(input);
  if (!p.success) return fail("Invalid request");
  return act(async ({ db, id }) => {
    for (const { videoId, slotAt } of p.data.items) {
      const { data: v } = await db.from("videos").select("game_id,status").eq("id", videoId).eq("user_id", id).maybeSingle();
      if (!v || v.status !== "awaiting_approval") return "Video is not waiting for approval";
      const { data: st } = await db.from("game_post_settings").select("platforms").eq("game_id", v.game_id).eq("user_id", id).maybeSingle();
      const platforms: Platform[] = st?.platforms ?? [...PLATFORMS];
      const { data: accts } = await db.from("social_accounts").select("id,platform").eq("user_id", id).eq("status", "active");
      for (const pl of platforms) {
        const acct = accts?.find((a) => a.platform === pl)?.id ?? null;
        const patch: Row = { status: "scheduled", slot_at: iso(slotAt), social_account_id: acct };
        if (pl === "tiktok" && p.data.tiktok) patch.platform_opts = p.data.tiktok;
        const { error } = await db.from("posts").update(patch).eq("video_id", videoId).eq("user_id", id).eq("platform", pl).eq("status", "draft");
        if (error) return error.message;
      }
      const { error } = await db.from("videos").update({ status: "approved" }).eq("id", videoId).eq("user_id", id);
      if (error) return error.message;
    }
    return null;
  });
}

export async function rejectVideoAction(videoId: string): Promise<Out> {
  if (!uuid.safeParse(videoId).success) return fail("Invalid request");
  return act(async ({ db, id }) => {
    const { error } = await db.from("videos").update({ status: "rejected" }).eq("id", videoId).eq("user_id", id).eq("status", "awaiting_approval");
    return error?.message ?? null;
  });
}

export async function editCaptionAction(input: unknown): Promise<Out> {
  const p = z.object({ videoId: uuid, platform, text: z.string().max(5000), field: z.enum(["title", "description"]).optional() }).safeParse(input);
  if (!p.success) return fail("Invalid request");
  const { videoId, platform: pl, text, field } = p.data;
  const patch = pl === "youtube" && field === "title" ? { title: text.slice(0, 100) } : { caption: text };
  return act(async ({ db, id }) => {
    const { error } = await db.from("posts").update(patch).eq("video_id", videoId).eq("user_id", id).eq("platform", pl).in("status", ["draft", "scheduled"]);
    return error?.message ?? null;
  });
}

export async function unscheduleAction(videoId: string): Promise<Out> {
  if (!uuid.safeParse(videoId).success) return fail("Invalid request");
  return act(async ({ db, id }) => {
    const { error } = await db.from("posts").update({ status: "draft", slot_at: null }).eq("video_id", videoId).eq("user_id", id).eq("status", "scheduled");
    if (error) return error.message;
    const { error: e2 } = await db.from("videos").update({ status: "awaiting_approval" }).eq("id", videoId).eq("user_id", id).eq("status", "approved");
    return e2?.message ?? null;
  });
}

/** Sets the slot of every scheduled post of each video (post now = now, move = swapped slots). */
export async function setSlotsAction(input: unknown): Promise<Out> {
  const p = z.array(z.object({ videoId: uuid, slotAt: z.number().int() })).min(1).max(2).safeParse(input);
  if (!p.success) return fail("Invalid request");
  return act(async ({ db, id }) => {
    for (const { videoId, slotAt } of p.data) {
      const { error } = await db.from("posts").update({ slot_at: iso(slotAt) }).eq("video_id", videoId).eq("user_id", id).eq("status", "scheduled");
      if (error) return error.message;
    }
    return null;
  });
}

const times = z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)).min(1).max(3);
export async function saveSettingsAction(input: unknown): Promise<Out> {
  const p = z.object({
    gameId: uuid,
    settings: z.object({
      times: times.optional(), perDay: z.number().int().min(1).max(3).optional(), timezone: z.string().max(60).optional(),
      tiktok: z.record(z.string(), z.unknown()).nullable().optional(), content: z.record(z.string(), z.unknown()).optional(),
    }),
    platforms: z.array(platform).optional(),
    autopilot: z.boolean().optional(),
  }).safeParse(input);
  if (!p.success) return fail("Invalid request");
  const { gameId, settings: s, platforms, autopilot } = p.data;
  return act(async ({ db, id }) => {
    const { data: g } = await db.from("games").select("profile").eq("id", gameId).eq("user_id", id).maybeSingle();
    if (!g) return "Game not found";
    const patch: Row = { game_id: gameId, user_id: id, updated_at: new Date().toISOString() };
    if (s.times) patch.times = s.times;
    if (s.perDay) patch.per_day = s.perDay;
    if (s.timezone) patch.timezone = s.timezone;
    if (s.tiktok !== undefined) patch.tiktok = s.tiktok;
    if (platforms) patch.platforms = platforms;
    if (autopilot !== undefined) patch.autopilot = autopilot;
    const { error } = await db.from("game_post_settings").upsert(patch);
    if (error) return error.message;
    if (s.content) {
      const { error: e2 } = await db.from("games").update({ profile: { ...(g.profile ?? {}), contentSettings: s.content } }).eq("id", gameId).eq("user_id", id);
      return e2?.message ?? null;
    }
    return null;
  });
}

export async function addGameAction(input: unknown): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const p = z.object({ name: z.string().trim().min(1).max(100), placeId: z.string().regex(/^\d{1,15}$/), timezone: z.string().max(60).optional() }).safeParse(input);
  if (!p.success) return fail("Invalid game");
  try {
    const c = await who();
    if (!c) return fail("Sign in again");
    const r = await fetch(`https://apis.roblox.com/universes/v1/places/${p.data.placeId}/universe`, { signal: AbortSignal.timeout(8000) });
    const universeId = r.ok ? ((await r.json()) as { universeId?: number }).universeId : undefined;
    if (!universeId) return fail("Couldn't find that game on Roblox");
    const { data, error } = await c.db.from("games").insert({
      user_id: c.id, universe_id: universeId, place_id: Number(p.data.placeId), name: p.data.name, ownership_confirmed_at: new Date().toISOString(),
    }).select("id").single();
    if (error) return fail(error.code === "23505" ? "That game is already added" : "Couldn't add the game");
    const { data: accts } = await c.db.from("social_accounts").select("platform").eq("user_id", c.id).eq("status", "active");
    const connected = [...new Set((accts ?? []).map((a) => a.platform))];
    await c.db.from("game_post_settings").insert({
      game_id: data.id, user_id: c.id, ...(connected.length ? { platforms: connected } : {}), timezone: p.data.timezone ?? "UTC",
    });
    return { ok: true, id: data.id };
  } catch {
    return fail("Couldn't add the game");
  }
}

export async function removeGameAction(gameId: string): Promise<Out> {
  if (!uuid.safeParse(gameId).success) return fail("Invalid request");
  return act(async ({ db, id }) => {
    const { error } = await db.from("games").delete().eq("id", gameId).eq("user_id", id);
    return error?.message ?? null;
  });
}
