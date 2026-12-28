// Real dependencies for the Trigger.dev tasks. Every service reads its keys from env and throws a clear
// error only when a task actually needs the missing one, so indexing/deploy never crashes.
import { createWriteStream, createReadStream, existsSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import Anthropic from "@anthropic-ai/sdk";
import { createBrain, studyLessons, findIdeas } from "@bloxreel/brain";
import { checkClip, fitTalk, planEdit, render, validateOutput, type ClipInfo } from "@bloxreel/editor";
import { createMailer } from "@bloxreel/emails";
import { createZernio, mergeMetrics, type Metrics, type Platform, type PlatformAdapter } from "@bloxreel/platforms";
import { AI_CAPS_USD, badWords, LIMITS, PLAN_IDS, PLATFORMS, PLANS, VIDEOS_PER_MONTH, parseRecipe, postsPerDay, type PlanId } from "@bloxreel/shared";
import { Resend } from "resend";
import type {
  ApproveResult, Brain, CloseResult, Db, Deps, JobConfig, KillSwitch, Media, NudgeTarget, PostRow, SocialRow, Storage, UserRow, VideoRow,
} from "./deps";
import type { LearnDeps, LessonRow, StudyPost } from "./logic/learn";
import type { IdeasDeps } from "./logic/ideas";
import { noLinks } from "./logic/common";
import { toTemplateProps } from "./email-props";

const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
};
const ms = (t: string | null | undefined) => (t ? Date.parse(t) : null);
const iso = (n: number) => new Date(n).toISOString();
const must = <T>(r: { data: T | null; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
};
const ok = (r: { error: { message: string } | null }, what: string) => {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
};

type Res<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
const PAGE = 1000;
/** Supabase returns at most 1000 rows per select. The query needs a stable order. */
export async function allRows<T>(q: (from: number, to: number) => Res<T>, what: string): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; ; i += PAGE) {
    const rows = must(await q(i, i + PAGE - 1), what);
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}
/** Ids travel in the URL, so a long list is split. */
async function inChunks<T>(ids: string[], q: (chunk: string[], from: number, to: number) => Res<T>, what: string): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 100) out.push(...(await allRows((f, t) => q(ids.slice(i, i + 100), f, t), what)));
  return out;
}

// ---------- row mappers ----------
/* eslint-disable @typescript-eslint/no-explicit-any */
const toPost = (r: any): PostRow => ({
  id: r.id, userId: r.user_id, videoId: r.video_id, socialAccountId: r.social_account_id, platform: r.platform,
  title: r.title, caption: r.caption, hashtags: r.hashtags ?? [], platformOpts: r.platform_opts ?? {}, slotAt: ms(r.slot_at),
  status: r.status, platformPostId: r.platform_post_id, attempts: r.attempts, lastError: r.last_error,
});
const toVideo = (r: any): VideoRow => ({
  id: r.id, userId: r.user_id, gameId: r.game_id, status: r.status, recipe: r.recipe, masterKey: r.master_key, previewKey: r.preview_key,
  bytes: r.bytes === null ? null : Number(r.bytes), durationS: r.duration_s, isTrial: r.is_trial, parentId: r.parent_id, createdAt: ms(r.created_at) ?? 0,
});
const toSocial = (r: any): SocialRow => ({
  id: r.id, userId: r.user_id, platform: r.platform, platformUserId: r.platform_user_id, zernioAccountId: r.zernio_account_id ?? "",
  handle: r.handle, status: r.status,
});
/* eslint-enable @typescript-eslint/no-explicit-any */

export function supabaseAdmin(): SupabaseClient {
  return createClient(need("NEXT_PUBLIC_SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
}

// ---------- Db ----------
export function makeDb(s: SupabaseClient, now: () => number = Date.now): Db {
  // A read error must throw (and retry), not look like "row is gone".
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const one = async (table: string, cols: string, id: string): Promise<any> => must(await s.from(table).select(cols).eq("id", id).maybeSingle(), `read ${table}`);
  /** Bought something and did not get the money back. */
  const paidUsers = async (ids: string[]) => {
    const out = new Set<string>();
    for (let i = 0; i < ids.length; i += 100) for (const id of must(await s.rpc("paying_users", { p_users: ids.slice(i, i + 100), p_bought: true }), "paid users") as string[]) out.add(id);
    return out;
  };
  return {
    async getPost(id) {
      const r = await one("posts", "*", id);
      return r ? toPost(r) : null;
    },
    async claimPost(id, runId) {
      const r = await one("posts", "attempts", id);
      if (!r) return false;
      const patch = { status: "publishing", run_id: runId, attempts: r.attempts + 1, last_error: null, updated_at: iso(now()) };
      const fresh = must(await s.from("posts").update(patch).eq("id", id).eq("status", "scheduled").lte("slot_at", iso(now())).select("id"), "claimPost");
      if (fresh.length) return true;
      return must(await s.from("posts").update(patch).eq("id", id).eq("status", "publishing").eq("run_id", runId).select("id"), "claimPost retry").length > 0;
    },
    async listStuckPosts(beforeMs) {
      return must(await s.from("posts").select("*").eq("status", "publishing").lt("updated_at", iso(beforeMs)).order("updated_at").limit(200), "listStuckPosts").map(toPost);
    },
    async getDuePosts(at, limit) {
      const r = await s.from("posts").select("*").eq("status", "scheduled").lte("slot_at", iso(at)).order("slot_at").limit(limit);
      return must(r, "getDuePosts").map(toPost);
    },
    async markPost(id, p) {
      const patch: Record<string, unknown> = { updated_at: iso(now()) };
      if (p.status !== undefined) patch.status = p.status;
      if (p.platformPostId !== undefined) patch.platform_post_id = p.platformPostId;
      if (p.attempts !== undefined) patch.attempts = p.attempts;
      if (p.lastError !== undefined) patch.last_error = p.lastError;
      ok(await s.from("posts").update(patch).eq("id", id), "markPost");
    },
    async listPostsForStats(sinceMs) {
      const rows = await allRows((f, t) => s.from("posts").select("*, profiles!inner(id), videos(duration_s), post_stats(checkpoint, metrics, fetched_at)").is("profiles.deleted_at", null).is("profiles.blocked_at", null).eq("status", "published").not("platform_post_id", "is", null).gte("slot_at", iso(sinceMs)).order("id").range(f, t), "listPostsForStats");
      return rows.map((row) => {
        const stats = ((row.post_stats ?? []) as { metrics: Metrics; fetched_at: string }[]).map((x) => ({ m: x.metrics, at: Date.parse(x.fetched_at) })).sort((a, b) => a.at - b.at);
        return {
          post: toPost(row), lastStatsAt: stats.at(-1)?.at ?? null, durationS: (row.videos as { duration_s: number | null } | null)?.duration_s ?? null,
          stored: stats.reduce<Metrics | null>((old, x) => mergeMetrics(old, x.m), null),
        };
      });
    },
    async listFailedPosts(sinceMs) {
      return (await allRows((f, t) => s.from("posts").select("*").in("status", ["failed", "needs_reconnect"]).gte("updated_at", iso(sinceMs)).order("id").range(f, t), "listFailedPosts")).map(toPost);
    },
    async forgetOldYoutubeStats(beforeMs) {
      ok(await s.rpc("forget_old_youtube_stats", { p_before: iso(beforeMs) }), "forget_old_youtube_stats");
    },
    async insertMetric(postId, userId, checkpoint, m: Metrics) {
      ok(await s.from("post_stats").upsert({ post_id: postId, user_id: userId, checkpoint, metrics: m, fetched_at: iso(now()) }, { onConflict: "post_id,checkpoint" }), "insertMetric");
    },

    async getSocial(id) {
      const r = await one("social_accounts", "*", id);
      return r ? toSocial(r) : null;
    },
    async markSocial(id, status) {
      ok(await s.from("social_accounts").update({ status }).eq("id", id), "markSocial");
    },
    async listStaleSocials() {
      const rows = must(await s.rpc("stale_socials"), "stale_socials") as { id: string; user_id: string; zernio_account_id: string | null }[];
      return rows.map((r) => ({ id: r.id, userId: r.user_id, zernioAccountId: r.zernio_account_id }));
    },
    async disconnectSocials(userId, ids) {
      ok(await s.rpc("disconnect_socials", { p_user: userId, p_accounts: ids }), "disconnect_socials");
    },
    async listSocialProfiles() {
      const rows = await allRows((f, t) => s.from("profiles").select("zernio_profile_id").not("zernio_profile_id", "is", null).is("deleted_at", null).order("id").range(f, t), "listSocialProfiles");
      return rows.map((p) => p.zernio_profile_id as string);
    },
    async knownZernioIds(ids) {
      const rows = await inChunks(ids, (c, f, t) => s.from("social_accounts").select("zernio_account_id").in("zernio_account_id", c).order("id").range(f, t), "knownZernioIds");
      return new Set(rows.map((r) => r.zernio_account_id as string));
    },
    async forgetOrphanStats() {
      ok(await s.rpc("forget_orphan_stats"), "forget_orphan_stats");
    },

    async getUser(id): Promise<UserRow | null> {
      const r = await one("profiles", "id, email, blocked_at, deleted_at", id);
      return r ? { id: r.id, email: r.email, blockedAt: ms(r.blocked_at ?? r.deleted_at) } : null;
    },
    async claimEmail(userId, kind, ref) {
      const r = await s.from("email_log").insert({ user_id: userId, kind, ref });
      if (r.error?.code === "23505") return false;
      ok(r, "claimEmail");
      return true;
    },
    async optionalMailToken(userId) {
      const r = await one("profiles", "email_token, emails_off_at, deleted_at", userId);
      return r && !r.emails_off_at && !r.deleted_at ? (r.email_token as string) : null;
    },
    async unclaimEmail(userId, kind, ref) {
      ok(await s.from("email_log").delete().eq("user_id", userId).eq("kind", kind).eq("ref", ref), "unclaimEmail");
    },
    async emailSentSince(userId, kind, refPrefix, sinceMs) {
      const r = await s.from("email_log").select("id").eq("user_id", userId).eq("kind", kind).like("ref", `${refPrefix.replace(/[%_\\]/g, "\\$&")}%`).gte("sent_at", iso(sinceMs)).limit(1);
      return must(r, "emailSentSince").length > 0;
    },
    // email_log needs a user, so ops-mail dedupe keys live in app_settings (primary key = the key).
    async claimOnce(key) {
      const r = await s.from("app_settings").insert({ key: `once:${key}`, value: "1" });
      if (r.error?.code === "23505") return false;
      ok(r, "claimOnce");
      return true;
    },
    async audit(userId, action, meta = {}) {
      ok(await s.from("audit_log").insert({ user_id: userId, action, meta }), "audit");
    },

    async getVideo(id) {
      const r = await one("videos", "*", id);
      return r ? toVideo(r) : null;
    },
    async markVideo(id, p, onlyIf) {
      const patch: Record<string, unknown> = { updated_at: iso(now()) };
      if (p.status !== undefined) patch.status = p.status;
      if (p.masterKey !== undefined) patch.master_key = p.masterKey;
      if (p.previewKey !== undefined) patch.preview_key = p.previewKey;
      if (p.bytes !== undefined) patch.bytes = p.bytes;
      if (p.durationS !== undefined) patch.duration_s = p.durationS;
      if (p.error !== undefined) patch.error = p.error;
      if (p.introS !== undefined) patch.intro_s = p.introS;
      const q = s.from("videos").update(patch).eq("id", id);
      return must(await (onlyIf ? q.in("status", onlyIf) : q).select("id"), "markVideo").length > 0;
    },
    async closeVideo(videoId, from, reason, cap) {
      return must(await s.rpc("close_video", { p_video: videoId, p_from: from, p_to: "failed", p_error: reason, p_cap: cap }), "close_video") as CloseResult;
    },
    async listReadyVideos({ before, userId }) {
      const rows = await allRows((f, t) => {
        let q = s.from("videos").select("id, user_id, is_trial, profiles!inner(id)").is("profiles.deleted_at", null).is("profiles.blocked_at", null).eq("status", "ready").not("master_key", "is", null);
        if (before !== undefined) q = q.lt("updated_at", iso(before));
        if (userId) q = q.eq("user_id", userId);
        return q.order("id").range(f, t);
      }, "listReadyVideos");
      const paid = await paidUsers([...new Set(rows.filter((v) => v.is_trial).map((v) => v.user_id as string))]);
      return rows.filter((v) => !v.is_trial || paid.has(v.user_id)).map((v) => v.id as string);
    },
    settleVersions: async (videoId) => must(await s.rpc("settle_versions", { p_video: videoId }), "settle_versions") === true,
    hasPaid: async (userId) => (await paidUsers([userId])).has(userId),
    finishRevision: async (childId) => must(await s.rpc("finish_revision", { p_child: childId }), "finish_revision") === true,
    async getGamePosting(gameId) {
      const g = await one("games", "name, user_id, profile, game_post_settings(*)", gameId);
      const raw = g?.game_post_settings;
      const p = ((Array.isArray(raw) ? raw[0] : raw) ?? {}) as Record<string, unknown>; // one-to-one comes back as an object
      const perDay = (p.per_day as number) ?? 1;
      const intro = g?.profile?.contentSettings?.introTemplate === true;
      // What the plan no longer has stays saved but does not count (after a downgrade).
      const plan = perDay > 1 || intro ? (must(await s.rpc("plan_now", { p_user: g.user_id }), "plan_now") as { plan: PlanId }[])[0]?.plan ?? null : null;
      // same defaults as apps/web/src/lib/data/server.ts for a game without a settings row
      return {
        gameName: g?.name ?? "my game", autopilot: p.autopilot === true, platforms: (p.platforms as Platform[]) ?? [...PLATFORMS],
        times: (p.times as string[]) ?? ["18:00"], perDay: Math.min(perDay, postsPerDay(plan)), timezone: (p.timezone as string) ?? "UTC",
        introTemplate: intro && !!plan,
      };
    },
    async listGameSlots(gameId) {
      const rows = await allRows((f, t) => s.from("posts").select("id, slot_at, videos!inner(game_id)").eq("videos.game_id", gameId).not("status", "in", "(draft,cancelled)").gte("slot_at", iso(now() - 2 * 86_400_000)).order("id").range(f, t), "listGameSlots");
      return rows.map((p) => Date.parse(p.slot_at as string));
    },
    async createDraftPosts(v, drafts) {
      if (!drafts.length) return;
      ok(await s.from("posts").upsert(drafts.map((p) => ({ ...p, user_id: v.userId, video_id: v.id })), { onConflict: "video_id,platform", ignoreDuplicates: true }), "createDraftPosts");
    },
    async approveVideo(userId, videoId, slotAt) {
      const { error } = await s.rpc("approve_videos", { p_user: userId, p_items: [{ videoId, slotAt: iso(slotAt) }], p_tiktok: null });
      if (!error) return "ok";
      const known = (["slot_taken", "no_accounts", "tiktok_privacy", "not_waiting", "set_locked", "new_version"] as ApproveResult[]).find((k) => error.message.includes(k));
      if (known) return known;
      throw new Error(`approve_videos: ${error.message}`);
    },
    async addUploadStrike(userId) {
      return Number(must(await s.rpc("add_upload_strike", { p_user: userId }), "add_upload_strike"));
    },
    async clearUploadStrikes(userId) {
      ok(await s.from("profiles").update({ upload_strikes: 0 }).eq("id", userId), "clearUploadStrikes");
    },
    async listClipKeys(videoId) {
      const r = await s.from("moments").select("id, clip_key").eq("video_id", videoId);
      return must(r, "listClipKeys").map((m) => ({ clipId: m.id as string, key: m.clip_key as string }));
    },
    async listStuckVideos({ processingBefore, recordingBefore, editingBefore, versionBefore }) {
      // A new version is planned right after the click. Without a plan this long after, that run was killed.
      const c = await s.from("videos").select("*").eq("status", "validating").not("parent_id", "is", null).is("recipe", null).lt("updated_at", iso(versionBefore));
      const a = await s.from("videos").select("*").in("status", ["reserved", "recording"]).lt("updated_at", iso(recordingBefore));
      const b = await s.from("videos").select("*").in("status", ["uploading", "validating"]).lt("updated_at", iso(processingBefore));
      const rows = [...must(a, "stuck a"), ...must(b, "stuck b"), ...must(c, "stuck versions")]
        .filter((v) => v.status !== "uploading" || !v.recipe || Date.parse(v.updated_at) < editingBefore);
      return [...new Map(rows.map((v) => [v.id as string, v])).values()]
        .map(toVideo);
    },

    async listOldRawClips(beforeMs) {
      // Versions share clips: the database keeps a file while a newer version still uses it.
      const rows = await allRows((f, t) => s.rpc("old_raw_clips", { p_before: iso(beforeMs) }).order("id").range(f, t), "listOldRawClips") as { id: string; clip_key: string; video_id: string; user_id: string }[];
      return rows.map((m) => ({ momentId: m.id as string, key: m.clip_key as string, voiceDir: `u/${m.user_id}/v/${m.video_id}/voice/` }));
    },
    async deleteMoments(ids) {
      for (let i = 0; i < ids.length; i += 100) ok(await s.from("moments").delete().in("id", ids.slice(i, i + 100)), "deleteMoments");
    },
    async listOldTrialPreviews(beforeMs) {
      const rows = await allRows((f, t) => s.from("videos").select("id, user_id, status, preview_key, master_key").eq("is_trial", true).or("preview_key.not.is.null,and(status.eq.ready,master_key.not.is.null)").lt("created_at", iso(beforeMs)).order("id").range(f, t), "listOldTrialPreviews");
      const paid = await paidUsers([...new Set(rows.map((v) => v.user_id as string))]);
      return rows.map((v) => {
        const gone = v.status === "ready" && !paid.has(v.user_id); // nobody paid: the clean copy goes too
        return { videoId: v.id as string, keys: [v.preview_key, gone ? v.master_key : null].filter((k): k is string => !!k), gone };
      });
    },
    async listDeadMasters({ closedBefore, postedBefore, heldBefore }) {
      const closed = await allRows((f, t) => s.from("videos").select("id, master_key, preview_key").in("status", ["rejected", "refunded", "failed"]).not("master_key", "is", null).lt("updated_at", iso(closedBefore)).order("id").range(f, t), "dead masters");
      const posted = await allRows((f, t) => s.from("videos").select("id, master_key, preview_key, updated_at, posts(status)").eq("status", "posted").not("master_key", "is", null).lt("updated_at", iso(postedBefore)).order("id").range(f, t), "posted masters");
      // A post the user can still try again needs the file.
      const done = posted.filter((v) => !(v.posts as { status: string }[]).some((p) =>
        ["scheduled", "publishing"].includes(p.status) || (["failed", "needs_reconnect"].includes(p.status) && Date.parse(v.updated_at as string) >= heldBefore)));
      return [...closed, ...done].map((v) => ({ videoId: v.id as string, keys: [v.master_key, v.preview_key].filter((k): k is string => !!k) }));
    },
    async listTrash(beforeMs) {
      return must(await s.from("storage_trash").select("id, prefix").lt("created_at", iso(beforeMs)).order("id").limit(1000), "listTrash").map((t) => ({ id: Number(t.id), prefix: t.prefix as string }));
    },
    async deleteTrash(id) {
      ok(await s.from("storage_trash").delete().eq("id", id), "deleteTrash");
    },
    async listLeftoverProfiles() {
      return must(await s.from("profiles").select("id, zernio_profile_id").not("deleted_at", "is", null).not("zernio_profile_id", "is", null).order("deleted_at").limit(500), "listLeftoverProfiles").map((p) => ({ userId: p.id as string, profileId: p.zernio_profile_id as string }));
    },
    async clearProfile(userId) {
      ok(await s.from("profiles").update({ zernio_profile_id: null }).eq("id", userId), "clearProfile");
    },
    async listSoftDeletedUsers(beforeMs) {
      const r = await s.from("profiles").select("id").not("deleted_at", "is", null).lt("deleted_at", iso(beforeMs));
      return must(r, "listSoftDeletedUsers").map((p) => p.id as string);
    },
    async hardDeleteUser(userId) {
      // Cascades from auth.users through profiles to every user table; trial_claims and billing_events stay.
      const r = await s.auth.admin.deleteUser(userId);
      if (r.error) throw new Error(`hardDeleteUser: ${r.error.message}`);
    },

    async listDeletedSubs() {
      const rows = await allRows((f, t) => s.from("subscriptions").select("user_id, paddle_subscription_id, profiles!inner(deleted_at)").in("status", ["active", "past_due", "paused"]).not("profiles.deleted_at", "is", null).order("id").range(f, t), "listDeletedSubs");
      return rows.map((r) => ({ userId: r.user_id as string, subId: r.paddle_subscription_id as string }));
    },
    async markSubCanceled(subId) {
      ok(await s.from("subscriptions").update({ status: "canceled" }).eq("paddle_subscription_id", subId), "markSubCanceled");
    },

    async listRenewingSubs(fromMs, toMs) {
      const cols = "id, user_id, plan, billing_interval, current_period_end, resumes_at, profiles!inner(email)";
      const [renews, resumes] = await Promise.all([
        // resumes_at set = it pauses on that day instead of renewing
        s.from("subscriptions").select(cols).eq("status", "active").eq("cancel_at_period_end", false).is("resumes_at", null).gte("current_period_end", iso(fromMs)).lt("current_period_end", iso(toMs)),
        s.from("subscriptions").select(cols).neq("status", "canceled").gte("resumes_at", iso(fromMs)).lt("resumes_at", iso(toMs)),
      ]);
      return [...must(renews, "listRenewingSubs"), ...must(resumes, "listRenewingSubs paused")].map((x) => ({
        subId: x.id as string, userId: x.user_id as string, email: (x.profiles as unknown as { email: string }).email, plan: x.plan as string, interval: x.billing_interval === "year" ? "year" : "month",
        periodEnd: Date.parse((x.resumes_at ?? x.current_period_end) as string), ...(x.resumes_at ? { resumes: true } : {}),
      }));
    },
    async listRunwayGames() {
      // Only games that have posted or scheduled at least once: a brand-new game with no videos is not "out of runway".
      // Two weeks after the last post the mails stop, and a deleted account gets none.
      const rows = await allRows((f, t) => s.from("posts").select("status, slot_at, videos!inner(game_id, games!inner(name, user_id, profiles!inner(email, deleted_at, blocked_at)))").in("status", ["scheduled", "published"]).gte("slot_at", iso(now() - 14 * 86_400_000)).order("id").range(f, t), "listRunwayGames");
      type G = { game_id: string; games: { name: string; user_id: string; profiles: { email: string; deleted_at: string | null; blocked_at: string | null } } };
      const byGame = new Map<string, { gameId: string; gameName: string; userId: string; email: string; lastSlotAt: number | null }>();
      for (const row of rows) {
        const v = row.videos as unknown as G;
        if (v.games.profiles.deleted_at || v.games.profiles.blocked_at) continue;
        const g = byGame.get(v.game_id) ?? { gameId: v.game_id, gameName: v.games.name, userId: v.games.user_id, email: v.games.profiles.email, lastSlotAt: null };
        if (row.status === "scheduled" && row.slot_at) g.lastSlotAt = Math.max(g.lastSlotAt ?? 0, Date.parse(row.slot_at as string));
        byGame.set(v.game_id, g);
      }
      return [...byGame.values()];
    },
    async getWeeklyTotals(sinceMs) {
      const rows = await allRows((f, t) => s.from("posts").select("user_id, title, profiles!inner(email), post_stats(checkpoint, metrics)").eq("status", "published").gte("slot_at", iso(sinceMs)).is("profiles.deleted_at", null).is("profiles.blocked_at", null).order("id").range(f, t), "getWeeklyTotals");
      const rank = { "24h": 0, "72h": 1, "7d": 2 } as Record<string, number>;
      const out = new Map<string, { userId: string; email: string; posts: number; views: number; likes: number; comments: number; shares: number; bestTitle: string | null; bestViews: number; scheduledNextWeek?: number }>();
      for (const p of rows) {
        const stats = ((p.post_stats ?? []) as { checkpoint: string; metrics: Metrics }[]).sort((a, b) => rank[b.checkpoint]! - rank[a.checkpoint]!)[0]?.metrics;
        const t = out.get(p.user_id as string) ?? { userId: p.user_id as string, email: (p.profiles as unknown as { email: string }).email, posts: 0, views: 0, likes: 0, comments: 0, shares: 0, bestTitle: null, bestViews: 0 };
        t.posts++;
        t.views += stats?.views ?? 0; t.likes += stats?.likes ?? 0; t.comments += stats?.comments ?? 0; t.shares += stats?.shares ?? 0;
        if ((stats?.views ?? 0) > t.bestViews) { t.bestViews = stats!.views; t.bestTitle = (p.title as string | null) ?? null; }
        out.set(t.userId, t);
      }
      if (out.size) {
        const nowMs = now();
        const next = await inChunks([...out.keys()], (c, f, t) => s.from("posts").select("user_id").eq("status", "scheduled").gte("slot_at", iso(nowMs)).lt("slot_at", iso(nowMs + 7 * 86_400_000)).in("user_id", c).order("id").range(f, t), "weekly scheduled");
        for (const row of next) {
          const t = out.get(row.user_id as string);
          if (t) t.scheduledNextWeek = (t.scheduledNextWeek ?? 0) + 1;
        }
      }
      return [...out.values()];
    },
    async listNudgeTargets(sinceMs) {
      const out: NudgeTarget[] = [];
      // install: signed up, never linked a PC, never paid
      const a = await allRows((f, t) => s.from("profiles").select("id, email, created_at, devices(id), subscriptions(id)").is("deleted_at", null).is("blocked_at", null).gte("created_at", iso(sinceMs)).order("id").range(f, t), "nudge install");
      for (const p of a) {
        if ((p.devices as unknown[]).length === 0 && (p.subscriptions as unknown[]).length === 0) out.push({ userId: p.id, email: p.email, step: "install", sinceMs: Date.parse(p.created_at as string) });
      }
      // first_video: linked a PC recently, has no video yet, never paid
      const b = await allRows((f, t) => s.from("devices").select("user_id, created_at, profiles!inner(email, deleted_at, blocked_at)").gte("created_at", iso(sinceMs)).order("id").range(f, t), "nudge devices");
      const first = new Map<string, { email: string; at: number }>();
      for (const d of b) {
        const pr = d.profiles as unknown as { email: string; deleted_at: string | null; blocked_at: string | null };
        const at = Date.parse(d.created_at as string);
        if (!pr.deleted_at && !pr.blocked_at && at < (first.get(d.user_id as string)?.at ?? Infinity)) first.set(d.user_id as string, { email: pr.email, at });
      }
      if (first.size) {
        const ids = [...first.keys()];
        const [v, sub] = await Promise.all([
          inChunks(ids, (c, f, t) => s.from("videos").select("user_id").in("user_id", c).order("id").range(f, t), "nudge videos"),
          inChunks(ids, (c, f, t) => s.from("subscriptions").select("user_id").in("user_id", c).order("id").range(f, t), "nudge subs"),
        ]);
        const skip = new Set([...v, ...sub].map((r) => r.user_id as string));
        for (const [userId, f] of first) if (!skip.has(userId)) out.push({ userId, email: f.email, step: "first_video", sinceMs: f.at });
      }
      return out;
    },
    async listUnpaidTrialVideos(fromMs, toMs) {
      const rows = await allRows((f, t) => s.from("videos").select("id, user_id, created_at, profiles!inner(email)").eq("is_trial", true).eq("status", "ready").not("preview_key", "is", null).is("profiles.deleted_at", null).is("profiles.blocked_at", null).gte("created_at", iso(fromMs)).lt("created_at", iso(toMs)).order("id").range(f, t), "listUnpaidTrialVideos");
      const paid = await paidUsers(rows.map((x) => x.user_id as string)); // pack buyers count as paying too
      return rows.filter((x) => !paid.has(x.user_id)).map((x) => ({ userId: x.user_id as string, email: (x.profiles as unknown as { email: string }).email, videoId: x.id as string, createdAt: Date.parse(x.created_at as string) }));
    },
    async listWinBackCandidates(fromMs, toMs) {
      const r = await s.from("subscriptions").select("user_id, profiles!inner(email, deleted_at, blocked_at)").is("profiles.blocked_at", null).eq("status", "canceled").gte("updated_at", iso(fromMs)).lt("updated_at", iso(toMs));
      const rows = must(r, "listWinBackCandidates").filter((x) => !(x.profiles as unknown as { deleted_at: string | null }).deleted_at);
      if (!rows.length) return [];
      const live = new Set((await inChunks(rows.map((x) => x.user_id as string), (c, f, t) => s.from("subscriptions").select("user_id").in("user_id", c).neq("status", "canceled").order("id").range(f, t), "winback live")).map((x) => x.user_id as string));
      const seen = new Set<string>();
      return rows.filter((x) => !live.has(x.user_id) && !seen.has(x.user_id) && seen.add(x.user_id)).map((x) => ({ userId: x.user_id as string, email: (x.profiles as unknown as { email: string }).email }));
    },
    async getAiSpendSince(sinceMs) {
      return Number(must(await s.rpc("ai_spend_since", { p_since: iso(sinceMs) }), "ai_spend_since"));
    },
    async grantYearlyCredits() {
      return Number(must(await s.rpc("grant_yearly_credits", { p_videos: VIDEOS_PER_MONTH }), "grant_yearly_credits"));
    },
    async getKillSwitch(): Promise<KillSwitch> {
      const env = process.env.KILL_SWITCH;
      if (env === "batches" || env === "signups" || env === "all") return env;
      const r = await s.from("app_settings").select("value").eq("key", "kill_switch").maybeSingle();
      const v = r.data?.value;
      return v === "batches" || v === "signups" || v === "all" ? v : "none";
    },
    async setKillSwitch(v, reason) {
      ok(await s.from("app_settings").upsert({ key: "kill_switch", value: v, reason, updated_at: iso(now()) }), "setKillSwitch");
      await s.from("audit_log").insert({ user_id: null, action: "kill_switch_set", meta: { value: v, reason } });
    },
    async clearSpendStop(beforeMs) {
      // The reason says who set it: the spend check writes "daily AI spend ...", the admin page "admin <id>". One write, so a person's
      // change in between wins.
      const rows = must(await s.from("app_settings").update({ value: "none", reason: "spend stop ended", updated_at: iso(now()) })
        .eq("key", "kill_switch").eq("value", "batches").like("reason", "daily AI spend %").lt("updated_at", iso(beforeMs)).select("key"), "clearSpendStop");
      if (rows.length) await s.from("audit_log").insert({ user_id: null, action: "kill_switch_set", meta: { value: "none", reason: "spend stop ended" } });
    },
  };
}

// ---------- Storage (R2 or Supabase S3) ----------
export function makeStorage(): Storage {
  let c: S3Client | null = null;
  const bucket = () => need("R2_BUCKET");
  const s3 = () =>
    (c ??= new S3Client({
      // STORAGE_S3_ENDPOINT = Supabase Storage S3 (free prototype); otherwise Cloudflare R2.
      region: process.env.STORAGE_S3_REGION || "auto",
      endpoint: process.env.STORAGE_S3_ENDPOINT || `https://${need("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
      forcePathStyle: !!process.env.STORAGE_S3_ENDPOINT,
      credentials: { accessKeyId: need("R2_ACCESS_KEY_ID"), secretAccessKey: need("R2_SECRET_ACCESS_KEY") },
    }));
  return {
    signedGetUrl: (key, ttlS) => getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn: ttlS }),
    async read(key, start, end) {
      const r = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key, Range: `bytes=${start}-${end - 1}` }));
      return r.Body!.transformToByteArray();
    },
    async headObject(key) {
      try {
        const h = await s3().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
        return { size: h.ContentLength ?? 0 };
      } catch (e) {
        if ((e as { name?: string }).name === "NotFound" || (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
        throw e;
      }
    },
    async deleteObject(key) {
      await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
    },
    async deletePrefix(prefix) {
      if (!prefix.endsWith("/") || prefix.length < 4) throw new Error("deletePrefix needs a specific folder prefix"); // never wipe the bucket by mistake
      let token: string | undefined;
      do {
        const l = await s3().send(new ListObjectsV2Command({ Bucket: bucket(), Prefix: prefix, ContinuationToken: token }));
        const keys = (l.Contents ?? []).map((o) => ({ Key: o.Key! }));
        if (keys.length) await s3().send(new DeleteObjectsCommand({ Bucket: bucket(), Delete: { Objects: keys } }));
        token = l.IsTruncated ? l.NextContinuationToken : undefined;
      } while (token);
    },
    async download(key, dest) {
      const r = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
      await pipeline(r.Body as NodeJS.ReadableStream, createWriteStream(dest));
    },
    async upload(src, key, contentType) {
      const { size } = await stat(src);
      await s3().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: createReadStream(src), ContentLength: size, ContentType: contentType }));
    },
  };
}

// ---------- Media (@bloxreel/editor) ----------
export function makeMedia(): Media {
  return {
    async withTempDir(fn) {
      const dir = await mkdtemp(join(tmpdir(), "bloxreel-"));
      try {
        return await fn(dir);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    validate: validateOutput,
    async renderTrial({ recipe, clips, voicePath, watermark, previewOut, masterOut }) {
      let r = parseRecipe(recipe);
      const info: Record<string, ClipInfo> = {};
      for (const c of clips) {
        const p = await checkClip(c.path); // from a user's PC
        info[c.clipId] = { path: c.path, durationS: p.durationS, width: p.width, height: p.height, fps: p.fps, hasAudio: p.acodec !== "" };
      }
      const voice = voicePath && r.spoken ? r.spoken.map((l) => ({ path: voicePath, ...l })) : undefined;
      if (voice) r = fitTalk(r, info, voice);
      const assets = { ...editorAssets(r.music.trackId), ...(r.style && { musicPath: undefined }), voice };
      const plan = planEdit(r, info, assets, { watermark });
      if (previewOut) await render(plan, previewOut, "preview");
      await render({ ...plan, watermark: undefined }, masterOut, "master");
      return { durationS: plan.totalS };
    },
  };
}

// Editor assets: EDITOR_ASSETS_DIR, else the first folder that has fonts/font.ttf (deploy copies repo assets/ next to the build).
export function editorAssets(trackId: string, dirs = [process.env.EDITOR_ASSETS_DIR, join(process.cwd(), "assets"), join(process.cwd(), "../../assets")]) {
  const dir = dirs.find((d): d is string => !!d && existsSync(join(d, "fonts", "font.ttf")));
  if (!dir) throw new Error("editor assets not found (set EDITOR_ASSETS_DIR)");
  const music = join(dir, "music", `${trackId}.mp3`);
  return { captionFontPath: join(dir, "fonts", "caption.ttf"), comicFontPath: join(dir, "fonts", "comic.ttf"), talkDir: join(dir, "talk"), emojiDir: join(dir, "emoji"), bubbleDir: join(dir, "bubble"), fontPath: join(dir, "fonts", "font.ttf"), musicPath: existsSync(music) ? music : undefined, sfxDir: join(dir, "sfx") };
}

// ---------- Paddle ----------
// Plain REST: jobs need this one call, not the SDK. PADDLE_API_KEY and PADDLE_ENV must be set in Trigger.dev too.
export async function cancelSubscription(subId: string): Promise<void> {
  const env = need("PADDLE_ENV"); // guessing the sandbox would call a live subscription "not there"
  const base = env === "production" ? "https://api.paddle.com" : "https://sandbox-api.paddle.com";
  const key = need("PADDLE_API_KEY");
  const call = async (method: string, path: string, body?: object) => {
    const r = await fetch(`${base}/subscriptions/${encodeURIComponent(subId)}${path}`, {
      method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    });
    // Gone at the live API = nothing to charge. In the sandbox it may just be the wrong environment.
    if (r.status === 404 && env === "production") return { data: { status: "canceled", scheduled_change: null } };
    if (!r.ok) throw new Error(`paddle ${method} subscription: ${r.status}`);
    return (await r.json()) as { data: { status: string; scheduled_change: object | null } };
  };
  const { data } = await call("GET", "");
  if (data.status === "canceled") return;
  // Paddle keeps one planned change. A paused one is cancelled directly (developer.paddle.com, cancel a subscription), so a failed
  // cancel leaves its resume date alone.
  if (data.scheduled_change && data.status !== "paused") await call("PATCH", "", { scheduled_change: null });
  await call("POST", "/cancel", { effective_from: "immediately" });
}

// ---------- Platforms (Zernio), mail, brain ----------
// Without ZERNIO_API_KEY the adapters are never called: config.postingEnabled is false and the logic skips posting.
export const zernioConfigured = () => !!process.env.ZERNIO_API_KEY;

export function makePlatforms(): Record<Platform, PlatformAdapter> {
  const client = () => createZernio({ apiKey: need("ZERNIO_API_KEY") });
  const lazy = (platform: Platform): PlatformAdapter => ({
    platform,
    publish: (i) => client().adapter(platform).publish(i),
    checkStatus: (id) => client().adapter(platform).checkStatus(id),
    find: (key) => client().adapter(platform).find(key),
    cancel: (id) => client().adapter(platform).cancel(id),
    stats: (id, ctx) => client().adapter(platform).stats(id, ctx),
  });
  return { youtube: lazy("youtube"), tiktok: lazy("tiktok"), instagram: lazy("instagram") };
}

export async function deleteSocialProfile(profileId: string): Promise<void> {
  const z = createZernio({ apiKey: need("ZERNIO_API_KEY") });
  for (const a of await z.listAccounts(profileId).catch(() => [])) await z.deleteAccount(a.id); // left over when the first try failed
  await z.deleteProfile(profileId);
}

export const zernioAccounts: Deps["zernioAccounts"] = {
  list: async (profileId) => (await createZernio({ apiKey: need("ZERNIO_API_KEY") }).listAccounts(profileId)).map((a) => a.id),
  remove: (id) => createZernio({ apiKey: need("ZERNIO_API_KEY") }).deleteAccount(id),
};

export function makeSendEmail(): Deps["sendEmail"] {
  const key = process.env.RESEND_API_KEY;
  const mailer = createMailer({ resend: key ? new Resend(key) : null, from: process.env.EMAIL_FROM ?? "BloxReel <hello@mail.bloxreel.test>" });
  return async (template, to, data, unsubToken) => {
    // Templates are chosen by our own jobs; props are checked by the template's own types at the call site in the logic files.
    const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3100";
    const props = { ...toTemplateProps(template, data as Record<string, unknown>, site), ...(unsubToken ? { unsubscribeUrl: `${site}/api/unsubscribe?token=${unsubToken}` } : {}) };
    const r = await (mailer.send as (t: string, to: string, p: object) => ReturnType<typeof mailer.send>)(template, to, props);
    if (!r.ok) throw new Error(`email ${template} failed: ${r.reason}`);
  };
}

/** What is left of the user's AI budget this month, by plan. */
export const aiLeft = async (s: SupabaseClient, userId: string): Promise<number> =>
  Number(must(await s.rpc("ai_left", { p_user: userId, p_caps: AI_CAPS_USD }), "ai_left"));

export function makeBrain(s: SupabaseClient): Brain {
  return {
    async writePostCopy(videoId) {
      const key = process.env.ANTHROPIC_API_KEY;
      if (!key) return; // no key: posts keep their draft copy, the user edits it on the approve screen
      const q = await s.from("videos").select("user_id, recipe, games(name, profile)").eq("id", videoId).maybeSingle();
      ok(q, "writePostCopy video");
      const v = q.data as { user_id: string; recipe: unknown; games: { name: string; profile: object | null } | null } | null;
      if (!v?.recipe || (await aiLeft(s, v.user_id)) <= 0) return;
      const usage: PromiseLike<unknown>[] = [];
      const brain = createBrain({
        client: new Anthropic({ apiKey: key }),
        // A Supabase query is only sent once it is awaited or .then-ed: with a bare `void` the spend was never recorded.
        onUsage: (u) => void usage.push(s.from("ai_usage").insert({ user_id: v.user_id, video_id: videoId, provider: "anthropic", model: u.call, tokens_in: u.inputTokens, tokens_out: u.outputTokens, cost_usd: u.costUsd }).then((r) => r.error && logger.warn("ai_usage insert failed", { error: r.error.message }))),
      });
      // profile is {} for a new game, so the defaults go under it, not instead of it
      const game = { name: v.games?.name ?? "", genre: "", description: "", mechanics: [], currencies: [], rarityWords: [], ...(v.games?.profile ?? {}) };
      const c = await brain.writeCaptions({ game: game as never, recipe: parseRecipe(v.recipe) }).finally(() => Promise.all(usage));
      const copy = { youtube: { title: c.youtube.title, caption: c.youtube.description }, tiktok: { title: null, caption: c.tiktok.caption }, instagram: { title: null, caption: c.instagram.caption } };
      const hashtags = c.hashtags.map((t) => t.replace(/[^\p{L}\p{N}_]/gu, "")).filter(Boolean);
      // The plain copy of the drafts stays when the AI wrote something no post may carry.
      if (badWords([c.youtube.title, c.youtube.description, c.tiktok.caption, c.instagram.caption, ...hashtags].join(" "), game.name)) return;
      for (const p of ["youtube", "tiktok", "instagram"] as const) {
        ok(await s.from("posts").update({ title: copy[p].title && noLinks(copy[p].title, game.name), caption: noLinks(copy[p].caption, game.name), hashtags }).eq("video_id", videoId).eq("platform", p).eq("status", "draft"), "writePostCopy update");
      }
    },
  };
}

const logger = {
  info: (m: string, d?: object) => console.info(m, d ?? ""),
  warn: (m: string, d?: object) => console.warn(m, d ?? ""),
  error: (m: string, d?: object) => console.error(m, d ?? ""),
};

export function realDeps(): Deps {
  const s = supabaseAdmin();
  const config: JobConfig = {
    maxUploadBytes: 200 * 1024 * 1024,
    dailySpendAlertUsd: Number(process.env.AI_DAILY_ALERT_USD) || LIMITS.aiDailyAlertUsd, // unset or mistyped must not switch the stop off
    opsEmails: (process.env.OPS_EMAILS ?? "").split(",").map((x) => x.trim()).filter(Boolean),
    postingEnabled: zernioConfigured(),
  };
  return {
    db: makeDb(s), storage: makeStorage(), media: makeMedia(), platforms: makePlatforms(), deleteSocialProfile, zernioAccounts, cancelSubscription,
    sendEmail: makeSendEmail(), brain: makeBrain(s), logger, config, now: Date.now,
  };
}

// ---------- learning loop ----------
export function makeLearnDb(s: SupabaseClient): LearnDeps["db"] {
  const group = <T>(rows: { gameId: string; row: T }[]) => {
    const out = new Map<string, T[]>();
    for (const r of rows) out.set(r.gameId, [...(out.get(r.gameId) ?? []), r.row]);
    return out;
  };
  return {
    getKillSwitch: () => makeDb(s).getKillSwitch(),
    async gamesToStudy(now, limit) {
      const rows = must(await s.rpc("games_to_learn", { p_now: iso(now), p_limit: limit, p_plans: PLAN_IDS.filter((id) => PLANS[id].learns) }), "games_to_learn") as { game_id: string; user_id: string; name: string; timezone: string; studied_at: string | null }[];
      return rows.map((g) => ({ gameId: g.game_id, userId: g.user_id, name: g.name, timezone: g.timezone, studiedAt: g.studied_at }));
    },
    async listStudyPosts(gameIds, sinceMs) {
      const rows = await allRows((f, t) => s.from("posts")
        .select("id, video_id, platform, social_account_id, slot_at, videos!inner(game_id, recipe, duration_s, opening_signals, intro_s), post_stats(checkpoint, metrics)")
        .in("videos.game_id", gameIds).eq("status", "published").gte("slot_at", iso(sinceMs)).order("id").range(f, t), "listStudyPosts");
      return group(rows.map((p) => {
        const v = p.videos as unknown as { game_id: string; recipe: unknown; duration_s: number | null; opening_signals: unknown; intro_s: number | null };
        const introS = v.intro_s;
        const row: StudyPost = {
          id: p.id, videoId: p.video_id, platform: p.platform, channel: p.social_account_id ?? p.platform, slotAt: Date.parse(p.slot_at),
          // An intro plays before the recipe's first shot, so that shot is not the opening.
          recipe: introS ? { ...(v.recipe as object), introS } : v.recipe, durationS: v.duration_s,
          openingSignals: !introS && Array.isArray(v.opening_signals) ? v.opening_signals.map(String) : [],
          stats: p.post_stats as StudyPost["stats"],
        };
        return { gameId: v.game_id, row };
      }));
    },
    async listLessons(gameIds) {
      const rows = await allRows((f, t) => s.from("lessons").select("id, game_id, text, confidence, about, source, evidence").in("game_id", gameIds).is("retired_at", null).order("id").range(f, t), "listLessons");
      return group(rows.map((l) => {
        const row: LessonRow = { id: l.id, text: l.text, confidence: l.confidence, about: l.about, source: l.source, videos: Array.isArray(l.evidence) ? l.evidence.length : 0 };
        return { gameId: l.game_id as string, row };
      }));
    },
    async studySpend(userIds, sinceMs) {
      const rows = must(await s.rpc("study_spend_since", { p_users: userIds, p_since: iso(sinceMs) }), "study_spend_since") as { user_id: string; usd: number | string }[];
      return new Map(rows.map((r) => [r.user_id, Number(r.usd)]));
    },
    async saveStudy(g, now, change, drops) {
      return must(await s.rpc("save_study", { p_game: g.gameId, p_prev: g.studiedAt, p_now: iso(now), p_lessons: change.lessons, p_retire: change.retire, p_drops: drops }), "save_study") === true;
    },
  };
}

export function realLearnDeps(): LearnDeps {
  const s = supabaseAdmin();
  const key = process.env.ANTHROPIC_API_KEY;
  return {
    db: makeLearnDb(s), logger, now: Date.now,
    study: key ? async (userId, input) => {
      if ((await aiLeft(s, userId)) <= 0) throw new Error("the plan's AI budget for this month is used up");
      let costUsd = 0;
      const usage: PromiseLike<unknown>[] = [];
      const out = await studyLessons({
        client: new Anthropic({ apiKey: key }),
        onUsage: (u) => {
          costUsd += u.costUsd;
          // model = the call name, as in makeBrain: study_spend_since() counts these rows
          usage.push(s.from("ai_usage").insert({ user_id: userId, provider: "anthropic", model: u.call, tokens_in: u.inputTokens, tokens_out: u.outputTokens, cost_usd: u.costUsd }).then((r) => r.error && logger.warn("ai_usage insert failed", { error: r.error.message })));
        },
      }, input).finally(() => Promise.all(usage));
      return { out, costUsd };
    } : null,
  };
}

// ---------- weekly video ideas ----------
/** No user pays for this search, so it has its own cap (ai_usage needs a user). */
const IDEAS_CAP_USD = 0.5;

export function realIdeasDeps(): IdeasDeps {
  const s = supabaseAdmin(), db = makeDb(s), key = process.env.ANTHROPIC_API_KEY;
  return {
    db: {
      getKillSwitch: () => db.getKillSwitch(),
      claimOnce: (k) => db.claimOnce(k),
      async saveIdeas(week, ideas) {
        ok(await s.from("ideas").insert(ideas.map(({ sourceUrl, ...i }) => ({ ...i, week, source_url: sourceUrl }))), "saveIdeas");
      },
    },
    find: key ? (today) => findIdeas({
      client: new Anthropic({ apiKey: key }), budget: { leftUsd: IDEAS_CAP_USD },
      onUsage: (u) => logger.info("ideas: AI spend", { call: u.call, usd: u.costUsd }),
    }, today) : null,
    logger, now: Date.now,
  };
}
