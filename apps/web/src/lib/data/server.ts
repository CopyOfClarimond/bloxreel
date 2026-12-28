"use server";

import { z } from "zod";
import { cleanWish, isPlanId, isWish, PLANS, LIMITS, maxGames, PLATFORMS, socialSets, TIKTOK_PRIVACY, type FormatId, type Platform, type SocialSet, learns, postsPerDay } from "@bloxreel/shared";
import { mergeMetrics, type Metrics } from "@bloxreel/platforms";
import { runReadWish } from "@/lib/server/hooks";
import type { Content } from "@/lib/server/plan-input";
import { signedGetUrl } from "@/lib/server/r2";
import { limit } from "@/lib/ratelimit";
import { currentPlan, freeVideosLeft } from "@/lib/server/plan";
import { freeSlots } from "@/lib/server/slots";
import { watchKey } from "@/lib/server/videos";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { gameLimitText } from "./plan";
import { thinCurve, viewSeries } from "./retention";
import type { Captions, DashboardData, Game, Lesson, Post, Stats, Video } from "./types";

// Real-mode data layer. Reads use the signed-in user's session (RLS). Writes use the service role
// because `authenticated` has no write grants; every write is scoped by the verified user id.

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;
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
  const [games, settings, lessons, videos, profile, subs, devices, socials, bal, notes] = await Promise.all([
    sb.from("games").select("*").order("created_at").order("id"),
    sb.from("game_post_settings").select("*"),
    sb.from("lessons").select("*").is("retired_at", null).order("created_at", { ascending: false }).limit(100),
    // Posts and stats come with their video: as separate selects they stop at 1000 rows, in no order, and views went missing.
    sb.from("videos").select("*, posts(*, post_stats(*))").order("created_at", { ascending: false }).limit(300),
    sb.from("profiles").select("email, trial_used_at").eq("id", id).maybeSingle(),
    sb.from("subscriptions").select("*").in("status", ["active", "past_due", "paused"]).order("updated_at", { ascending: false }).limit(1),
    sb.from("devices").select("id,name,last_seen_at").is("revoked_at", null),
    sb.from("social_accounts").select("platform,handle,status,set_no"),
    db.rpc("credit_balance", { p_user: id }),
    sb.from("taste_notes").select("id, text").is("retired_at", null).order("created_at", { ascending: false }).limit(20),
  ]);
  const err = [games, settings, lessons, videos, profile, subs, devices, socials, bal].find((r) => r.error);
  if (err) throw new Error(err.error!.message);

  const sub = subs.data?.[0] as Row | undefined;
  const plan = isPlanId(sub?.plan) ? sub.plan : null;
  // As plan_now in the database: a paused plan studies nothing.
  const learning = learns(sub?.status === "paused" ? null : plan);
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
        times: s.times ?? ["18:00"], perDay: Math.min(s.per_day ?? 1, postsPerDay(plan)), timezone: s.timezone ?? "UTC", tiktok: s.tiktok ?? null, socialSet: (s.social_set ?? 1) as SocialSet,
        content: g.profile?.contentSettings,
      },
    };
  });

  const postRows = ((videos.data ?? []) as Row[]).flatMap((v) => v.posts as Row[]);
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
      createdAt: ms(v.created_at), durationS: v.duration_s ?? 0, captions,
      hashtags: mine[0]?.hashtags ?? [], isTrial: !!v.is_trial, parentId: v.parent_id ?? undefined, hasPreview: !!watchKey(v as never), tiktok: tt && Object.keys(tt).length ? tt : undefined,
    };
  });

  const postList: Post[] = postRows
    .filter((p) => p.status !== "draft" && p.status !== "cancelled")
    .map((p) => ({ id: p.id, videoId: p.video_id, platform: p.platform, slotAt: ms(p.slot_at), status: p.status }));

  // Checkpoints merged per post; the series is cumulative views at 24h / 72h / 7d.
  const rank = { "24h": 0, "72h": 1, "7d": 2 } as const;
  const statByVideo: Record<string, Stats> = {};
  const viewsByVideo: Record<string, Parameters<typeof viewSeries>[0]> = {};
  const rankOf = (s: Row) => rank[s.checkpoint as keyof typeof rank];
  for (const p of postRows) {
    const rows = [...(p.post_stats as Row[])].sort((a, b) => rankOf(a) - rankOf(b));
    if (!rows.length) continue;
    const st = (statByVideo[p.video_id] ??= { perPlatform: {}, series: [] });
    (viewsByVideo[p.video_id] ??= []).push(rows.map((s) => ({ at: rankOf(s), views: s.metrics?.views })));
    // A later reading can lack the deep numbers an earlier one had.
    const m = rows.reduce<Partial<Metrics>>((old, s) => mergeMetrics(old as Metrics, s.metrics ?? {}), {});
    st.perPlatform[p.platform as Platform] = {
      views: m.views ?? 0, likes: m.likes ?? 0, comments: m.comments ?? 0, shares: m.shares ?? 0, avgViewDurationS: m.avgViewDurationS ?? 0,
      retention: m.retention && thinCurve(m.retention), drops: (learning && p.drops) || undefined,
    };
  }

  for (const [videoId, posts] of Object.entries(viewsByVideo)) statByVideo[videoId]!.series = viewSeries(posts);

  const lessonList: Lesson[] = (learning ? (lessons.data ?? []) : []).map((l: Row) => {
    const ev = Array.isArray(l.evidence) ? l.evidence : [];
    return {
      id: l.id, gameId: l.game_id, title: l.text, detail: `Based on ${ev.length} videos.`, trend: "flat", videos: ev.length,
      confidence: l.confidence, experiment: "", weight: l.weight ?? 0,
    };
  });

  const buckets = (bal.data ?? []) as { bucket: string; remaining: number }[];
  const sum = (f: (b: string) => boolean) => buckets.filter((b) => f(b.bucket)).reduce((n, b) => n + b.remaining, 0);
  const email = profile.data?.email ?? "";
  const trialUsedAt = profile.data?.trial_used_at ?? null;
  const freeVideos = freeVideosLeft({ plan, email, trialUsedAt, buckets });
  const videosLeft = sum((b) => b !== "pack") + (trialUsedAt ? 0 : freeVideos);
  const packVideos = sum((b) => b === "pack");
  const perDay = Math.max(1, gameList.reduce((n, g) => n + g.settings.perDay, 0));
  const accounts = (socials.data ?? []) as Row[];
  // A second set stays on the list after a downgrade, as long as it has accounts.
  const sets = ([1, 2] as const).filter((n) => n <= socialSets(plan) || accounts.some((a) => a.set_no === n));

  return {
    games: gameList, videos: videoList, posts: postList, stats: statByVideo, lessons: lessonList,
    account: {
      id,
      email, plan, videosLeft, freeVideos, packVideos,
      runwayDays: Math.floor((videosLeft + packVideos) / perDay),
      devicesLinked: (devices.data ?? []).length,
      socials: sets.flatMap((set) => PLATFORMS.map((platform) => {
        const of = accounts.filter((a) => a.platform === platform && a.set_no === set);
        const s = of.find((a) => a.status === "active") ?? of[0];
        return { platform, set, connected: s?.status === "active", handle: s?.handle ?? undefined };
      })),
    },
    notes: (notes.data ?? []) as { id: string; text: string }[],
    devices: (devices.data ?? []).map((d: Row) => ({ id: d.id, name: d.name, lastSeenAt: ms(d.last_seen_at), studioConnected: false })),
  };
}

type Out = { ok: true; notice?: string } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });
const uuid = z.string().uuid();
const platform = z.enum(PLATFORMS);

const TOO_FAST = "Too many changes at once. Wait a minute and try again.";
const IDEA_UNCLEAR = "Tell it what to make in a few plain words, like the idea, the captions or what to show.";

/** Forget one remembered note. */
export async function removeNoteAction(noteId: string): Promise<Out> {
  if (!uuid.safeParse(noteId).success) return fail("Invalid request");
  return act(async ({ db, id }) => {
    must(await db.from("taste_notes").delete().eq("id", noteId).eq("user_id", id));
    return null;
  });
}

// Throws inside `step` become a generic error so no DB text reaches the client; a returned string is shown to the user.
async function act(step: (c: NonNullable<Awaited<ReturnType<typeof who>>>) => Promise<string | null>): Promise<Out> {
  try {
    const c = await who();
    if (!c) return fail("Sign in again");
    if (!(await limit("api", c.id)).ok) return fail(TOO_FAST);
    const e = await step(c);
    return e ? fail(e) : { ok: true };
  } catch {
    return fail("Couldn't save. Nothing changed.");
  }
}

const must = (r: { error: { message: string } | null }) => {
  if (r.error) throw new Error(r.error.message);
};

// What the SQL functions (migration 20261216000000) raise, in the user's words. Each of them changes everything or nothing.
const REFUSED: Record<string, string> = {
  not_waiting: "This video isn't waiting for approval anymore.",
  new_version: "A new version of this video is being made.",
  no_accounts: "Connect a social account for this game first.",
  set_locked: "This game posts to account set 2, which needs Studio. Pick set 1 in the game's settings, or upgrade.",
  tiktok_privacy: "TikTok posts can only go to Everyone. Pick that for TikTok first.",
  slot_taken: "That time was just taken. Try again.",
  posting_now: "It's being posted right now, so it can't be changed.",
  not_scheduled: "This video isn't scheduled anymore.",
  bad_slot: "Pick a time within the next year.",
};
function refused(error: { message: string } | null): string | null {
  if (!error) return null;
  const k = Object.keys(REFUSED).find((x) => error.message.includes(x));
  if (!k) throw new Error(error.message);
  return REFUSED[k]!;
}

const tiktokOpts = z.object({
  privacy: z.enum(TIKTOK_PRIVACY).nullable(),
  comments: z.boolean(), duet: z.boolean(), stitch: z.boolean(),
  commercial: z.object({ on: z.boolean(), yourBrand: z.boolean(), branded: z.boolean() }),
});

const LIVE_VERSION = ["reserved", "recording", "uploading", "validating", "ready", "awaiting_approval", "approved", "posted"] as const;

/** Slots are picked here, not in the browser: a stale tab would send past or taken times. */
export async function approveVideosAction(input: unknown): Promise<Out> {
  const p = z.object({ videoIds: z.array(uuid).min(1).max(14), tiktok: tiktokOpts.nullable() }).safeParse(input);
  if (!p.success) return fail("Invalid request");
  return act(async ({ db, id }) => {
    const ids = [...new Set(p.data.videoIds)];
    const r = await db.from("videos").select("id,game_id,status").in("id", ids).eq("user_id", id);
    must(r);
    const rows = r.data ?? [];
    if (rows.length !== ids.length || new Set(rows.map((v) => v.game_id)).size !== 1) return REFUSED.not_waiting!;
    let open = ids.filter((x) => rows.find((v) => v.id === x)!.status !== "approved"); // double click: already done
    if (!open.length) return null;
    // "Approve all" leaves out what is being remade.
    const made = await db.from("videos").select("parent_id").in("parent_id", open).eq("user_id", id).in("status", [...LIVE_VERSION]);
    must(made);
    const remade = new Set((made.data ?? []).map((v) => v.parent_id));
    open = open.filter((x) => !remade.has(x));
    if (!open.length) return REFUSED.new_version!;
    for (let i = 0; ; i++) {
      const slots = await freeSlots(db, rows[0]!.game_id, open.length);
      if (slots.length < open.length) return "Add a posting time in this game's settings first.";
      const { error } = await db.rpc("approve_videos", {
        p_user: id, p_items: open.map((videoId, n) => ({ videoId, slotAt: iso(slots[n]!) })), p_tiktok: p.data.tiktok,
      });
      if (error?.message.includes("slot_taken") && i < 3) continue; // another tab or autopilot was faster
      return refused(error);
    }
  });
}

/** A short link for the owner, to watch or to download: the watermarked preview of a free video, the finished file of a paid one. */
export async function getPreviewUrlAction(videoId: string, download = false): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  if (!uuid.safeParse(videoId).success) return fail("Invalid request");
  try {
    const c = await who();
    if (!c) return fail("Sign in again");
    const r = await c.db.from("videos").select("status,is_trial,master_key,preview_key").eq("id", videoId).eq("user_id", c.id).maybeSingle();
    must(r);
    const key = r.data && watchKey(r.data);
    const url = key ? await signedGetUrl(key, download === true ? `bloxreel-${videoId.slice(0, 8)}.mp4` : undefined) : null;
    return url ? { ok: true, url } : fail("This video can't be played right now.");
  } catch {
    return fail("Couldn't load the video. Try again.");
  }
}

export async function rejectVideoAction(videoId: string): Promise<Out> {
  if (!uuid.safeParse(videoId).success) return fail("Invalid request");
  return act(async ({ db, id }) => {
    const r = await db.from("videos").update({ status: "rejected", updated_at: new Date().toISOString() }).eq("id", videoId).eq("user_id", id).in("status", ["awaiting_approval", "rejected"]).select("id");
    must(r);
    return r.data?.length ? null : REFUSED.not_waiting!;
  });
}

/** "Use more" / "Use less" on a lesson: the recipe route ranks lessons by it. */
export async function setLessonWeightAction(input: unknown): Promise<Out> {
  const p = z.object({ lessonId: uuid, weight: z.union([z.literal(-1), z.literal(0), z.literal(1)]) }).safeParse(input);
  if (!p.success) return fail("Invalid request");
  return act(async ({ db, id }) => {
    const r = await db.from("lessons").update({ weight: p.data.weight }).eq("id", p.data.lessonId).eq("user_id", id).is("retired_at", null).select("id");
    must(r);
    return r.data?.length ? null : "This lesson was replaced by a newer one.";
  });
}

export async function editCaptionAction(input: unknown): Promise<Out> {
  const p = z.object({ videoId: uuid, platform, text: z.string().max(5000), field: z.enum(["title", "description"]).optional() }).safeParse(input);
  if (!p.success) return fail("Invalid request");
  const { videoId, platform: pl, text, field } = p.data;
  const patch = pl === "youtube" && field === "title" ? { title: text.slice(0, 100) } : { caption: text };
  return act(async ({ db, id }) => {
    const r = await db.from("posts").update({ ...patch, updated_at: new Date().toISOString() }).eq("video_id", videoId).eq("user_id", id).eq("platform", pl).in("status", ["draft", "scheduled", "failed", "needs_reconnect"]).select("id");
    must(r);
    return r.data?.length ? null : "There's no post for this platform to change. It may be out already, or the platform is off for this game.";
  });
}

export async function unscheduleAction(videoId: string): Promise<Out> {
  if (!uuid.safeParse(videoId).success) return fail("Invalid request");
  return act(async ({ db, id }) => refused((await db.rpc("unschedule_video", { p_user: id, p_video: videoId })).error));
}

/** Sets the slot of every post of each video: one item = post now (also tries failed posts again), two = swapped slots. */
export async function setSlotsAction(input: unknown): Promise<Out> {
  const p = z.array(z.object({ videoId: uuid, slotAt: z.number().int().min(0).max(8.64e15) })).min(1).max(2).safeParse(input);
  if (!p.success) return fail("Invalid request");
  return act(async ({ db, id }) =>
    refused((await db.rpc("set_slots", { p_user: id, p_items: p.data.map((x) => ({ videoId: x.videoId, slotAt: iso(x.slotAt) })), p_retry: p.data.length === 1 })).error));
}

const timezone = z.string().max(60).refine((tz) => {
  try {
    return !!new Intl.DateTimeFormat("en-US", { timeZone: tz });
  } catch {
    return false;
  }
});
const times = z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)).min(1).max(3);
const contentSettings = z.object({
  music: z.enum(["hype", "chill", "funny", "epic"]), captionStyle: z.enum(["bold", "clean"]), introTemplate: z.boolean().default(false), avoid: z.string().max(300), ownIdea: z.string().max(300).optional(),
});

/** The stored content settings after a save. A new idea is read once here; the planner only ever sees what came out of that. */
async function contentToStore(db: Db, userId: string, content: z.infer<typeof contentSettings>, old: Content): Promise<Content | string> {
  const { ownIdea: typed, ...rest } = content;
  const idea = typed === undefined ? (old.ownIdea ?? "") : cleanWish(typed);
  if (idea === (old.ownIdea ?? "")) return { ...rest, ...(idea && { ownIdea: idea, ownIdeaPrefs: old.ownIdeaPrefs }) };
  if (!idea) return rest;
  const plan = await currentPlan(db, userId);
  if (!plan || !PLANS[plan].ownIdeas) return "Telling it what to make needs Studio.";
  if (!isWish(idea)) return IDEA_UNCLEAR;
  if (!(await limit("wishMinute", userId)).ok || !(await limit("wishDay", userId)).ok) return TOO_FAST;
  const read = await runReadWish({ wish: idea }, userId, null).catch(() => null);
  if (!read) return "We couldn't check your idea right now. Nothing changed, so try again later.";
  return read.ok ? { ...rest, ownIdea: idea, ownIdeaPrefs: { tweaks: read.tweaks, wishes: read.wishes } } : IDEA_UNCLEAR;
}
export async function saveSettingsAction(input: unknown): Promise<Out> {
  const p = z.object({
    gameId: uuid,
    settings: z.object({
      times: times.optional(), perDay: z.number().int().min(1).max(3).optional(), timezone: timezone.optional(),
      tiktok: tiktokOpts.nullable().optional(), content: contentSettings.optional(),
      socialSet: z.union([z.literal(1), z.literal(2)]).optional(),
    }),
    platforms: z.array(platform).optional(),
    autopilot: z.boolean().optional(),
  }).safeParse(input);
  if (!p.success) return fail("Invalid request");
  const { gameId, settings: s, platforms, autopilot } = p.data;
  let notice: string | undefined;
  const r = await act(async ({ db, id }) => {
    const r = await db.from("games").select("profile").eq("id", gameId).eq("user_id", id).maybeSingle();
    must(r);
    const g = r.data;
    if (!g) return "Game not found";
    if (s.socialSet && s.socialSet > socialSets(await currentPlan(db, id))) return "Account set 2 needs Studio.";
    if (s.perDay && s.perDay > 1) {
      const max = postsPerDay(await currentPlan(db, id));
      if (s.perDay > max) return `Your plan posts up to ${max} ${max === 1 ? "video" : "videos"} a day per game. A bigger plan posts more.`;
    }
    const patch: Row = { game_id: gameId, user_id: id, updated_at: new Date().toISOString() };
    const stored = s.content && (await contentToStore(db, id, s.content, (g.profile?.contentSettings ?? {}) as Content));
    if (typeof stored === "string") return stored;
    if (s.times) patch.times = [...new Set(s.times)].sort();
    if (s.perDay) patch.per_day = s.perDay;
    if (s.timezone) patch.timezone = s.timezone;
    if (s.tiktok !== undefined) patch.tiktok = s.tiktok;
    if (s.socialSet) patch.social_set = s.socialSet;
    if (platforms) patch.platforms = platforms;
    if (autopilot !== undefined) patch.autopilot = autopilot;
    let before: number | undefined;
    if (s.socialSet) {
      const old = await db.from("game_post_settings").select("social_set").eq("game_id", gameId).eq("user_id", id).maybeSingle();
      must(old);
      before = (old.data as { social_set?: number } | null)?.social_set ?? 1;
    }
    must(await db.from("game_post_settings").upsert(patch));
    if (stored) must(await db.from("games").update({ profile: { ...(g.profile ?? {}), contentSettings: stored } }).eq("id", gameId).eq("user_id", id));
    if (s.socialSet && s.socialSet !== before) {
      const moved = await db.rpc("move_game_posts", { p_user: id, p_game: gameId });
      must(moved);
      const n = Number(moved.data);
      if (n > 0) notice = `${n === 1 ? "1 scheduled post is now a draft" : `${n} scheduled posts are now drafts`}, because set ${s.socialSet} has no account for that platform.`;
    }
    return null;
  });
  return r.ok && notice ? { ...r, notice } : r;
}

export async function addGameAction(input: unknown): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const p = z.object({ name: z.string().trim().min(1).max(100), placeId: z.string().regex(/^\d{1,15}$/), timezone: timezone.optional().catch(undefined) }).safeParse(input);
  if (!p.success) return fail("Invalid game");
  try {
    const c = await who();
    if (!c) return fail("Sign in again");
    if (!(await limit("api", c.id)).ok) return fail(TOO_FAST);
    const { count, error: countErr } = await c.db.from("games").select("id", { count: "exact", head: true }).eq("user_id", c.id);
    if (countErr) return fail("Couldn't add the game");
    const plan = await currentPlan(c.db, c.id);
    const max = Math.min(maxGames(plan), LIMITS.maxGamesPerAccount);
    const full = `${gameLimitText(plan, count ?? 0) ?? `You can have up to ${max} games.`} ${plan === "studio" ? "Remove" : "Upgrade, or remove"} a game first.`;
    if ((count ?? 0) >= max) return fail(full);
    const r = await fetch(`https://apis.roblox.com/universes/v1/places/${p.data.placeId}/universe`, { signal: AbortSignal.timeout(8000) });
    const universeId = r.ok ? ((await r.json()) as { universeId?: number }).universeId : undefined;
    if (!universeId) return fail("Couldn't find that game on Roblox");
    // Counts again and adds the game with its settings in one step: two tabs cannot both take the last place.
    const { data: id, error } = await c.db.rpc("add_game", {
      p_user: c.id, p_universe: universeId, p_place: Number(p.data.placeId), p_name: p.data.name, p_timezone: p.data.timezone ?? "UTC", p_max: max,
    });
    if (error) return fail(error.message.includes("already_added") ? "That game is already added" : error.message.includes("game_limit") ? full : "Couldn't add the game");
    return { ok: true, id: id as string };
  } catch {
    return fail("Couldn't add the game");
  }
}

export async function removeGameAction(gameId: string): Promise<Out> {
  if (!uuid.safeParse(gameId).success) return fail("Invalid request");
  return act(async ({ db, id }) => {
    const { error } = await db.rpc("remove_game", { p_user: id, p_game: gameId });
    return error?.message.includes("posting_now") ? "One of its videos is being posted right now. Try again in a few minutes." : refused(error);
  });
}
