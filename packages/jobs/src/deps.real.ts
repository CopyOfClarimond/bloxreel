// Real dependencies for the Trigger.dev tasks. Every service reads its keys from env and throws a clear
// error only when a task actually needs the missing one, so indexing/deploy never crashes.
import { createWriteStream, createReadStream } from "node:fs";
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
import { createBrain } from "@bloxreel/brain";
import { planEdit, probe, render, validateOutput, type ClipInfo } from "@bloxreel/editor";
import { createMailer } from "@bloxreel/emails";
import {
  createInstagram, createTikTok, createYouTube, decryptToken, encryptToken, parseKey,
  type Metrics, type Platform, type PlatformAdapter,
} from "@bloxreel/platforms";
import { parseRecipe } from "@bloxreel/shared";
import { Resend } from "resend";
import type {
  Brain, Crypto, Db, Deps, JobConfig, KillSwitch, Media, NudgeTarget, PostRow, SocialRow, Storage, UserRow, VideoRow,
} from "./deps";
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

// ---------- row mappers ----------
/* eslint-disable @typescript-eslint/no-explicit-any */
const toPost = (r: any): PostRow => ({
  id: r.id, userId: r.user_id, videoId: r.video_id, socialAccountId: r.social_account_id, platform: r.platform,
  title: r.title, caption: r.caption, hashtags: r.hashtags ?? [], platformOpts: r.platform_opts ?? {}, slotAt: ms(r.slot_at),
  status: r.status, platformPostId: r.platform_post_id, attempts: r.attempts, lastError: r.last_error,
});
const toVideo = (r: any): VideoRow => ({
  id: r.id, userId: r.user_id, gameId: r.game_id, status: r.status, recipe: r.recipe, masterKey: r.master_key, previewKey: r.preview_key,
  bytes: r.bytes === null ? null : Number(r.bytes), durationS: r.duration_s, isTrial: r.is_trial, hasAi: r.has_ai, createdAt: ms(r.created_at) ?? 0,
});
const toSocial = (r: any): SocialRow => ({
  id: r.id, userId: r.user_id, platform: r.platform, platformUserId: r.platform_user_id, handle: r.handle, accessEnc: r.access_enc,
  refreshEnc: r.refresh_enc, expiresAt: ms(r.expires_at), status: r.status,
});
/* eslint-enable @typescript-eslint/no-explicit-any */

export function supabaseAdmin(): SupabaseClient {
  return createClient(need("NEXT_PUBLIC_SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
}

// ---------- Db ----------
export function makeDb(s: SupabaseClient, now: () => number = Date.now): Db {
  return {
    async getPost(id) {
      const r = await s.from("posts").select("*").eq("id", id).maybeSingle();
      return r.data ? toPost(r.data) : null;
    },
    async getDuePosts(at, limit) {
      const r = await s.from("posts").select("*").eq("status", "scheduled").not("social_account_id", "is", null).lte("slot_at", iso(at)).order("slot_at").limit(limit);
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
      const r = await s.from("posts").select("*, post_stats(fetched_at)").eq("status", "published").not("platform_post_id", "is", null).gte("slot_at", iso(sinceMs));
      return must(r, "listPostsForStats").map((row) => {
        const times = ((row.post_stats ?? []) as { fetched_at: string }[]).map((x) => Date.parse(x.fetched_at));
        return { post: toPost(row), lastStatsAt: times.length ? Math.max(...times) : null };
      });
    },
    async insertMetric(postId, userId, checkpoint, m: Metrics) {
      ok(await s.from("post_stats").upsert({ post_id: postId, user_id: userId, checkpoint, metrics: m, fetched_at: iso(now()) }, { onConflict: "post_id,checkpoint" }), "insertMetric");
    },

    async getSocial(id) {
      const r = await s.from("social_accounts").select("*").eq("id", id).maybeSingle();
      return r.data ? toSocial(r.data) : null;
    },
    async markSocial(id, status) {
      ok(await s.from("social_accounts").update({ status }).eq("id", id), "markSocial");
    },
    async saveTokens(id, t) {
      ok(await s.from("social_accounts").update({ access_enc: t.accessEnc, refresh_enc: t.refreshEnc, expires_at: t.expiresAt === null ? null : iso(t.expiresAt), key_version: t.keyVersion }).eq("id", id), "saveTokens");
    },
    async listSocialsExpiring(beforeMs) {
      const r = await s.from("social_accounts").select("*").eq("status", "active").not("expires_at", "is", null).lt("expires_at", iso(beforeMs));
      return must(r, "listSocialsExpiring").map(toSocial);
    },

    async getUser(id): Promise<UserRow | null> {
      const r = await s.from("profiles").select("id, email, blocked_at").eq("id", id).maybeSingle();
      return r.data ? { id: r.data.id, email: r.data.email, blockedAt: ms(r.data.blocked_at) } : null;
    },
    async claimEmail(userId, kind, ref) {
      const r = await s.from("email_log").insert({ user_id: userId, kind, ref });
      if (r.error?.code === "23505") return false;
      ok(r, "claimEmail");
      return true;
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
      const r = await s.from("videos").select("*").eq("id", id).maybeSingle();
      return r.data ? toVideo(r.data) : null;
    },
    async markVideo(id, p) {
      const patch: Record<string, unknown> = { updated_at: iso(now()) };
      if (p.status !== undefined) patch.status = p.status;
      if (p.masterKey !== undefined) patch.master_key = p.masterKey;
      if (p.previewKey !== undefined) patch.preview_key = p.previewKey;
      if (p.bytes !== undefined) patch.bytes = p.bytes;
      if (p.durationS !== undefined) patch.duration_s = p.durationS;
      if (p.error !== undefined) patch.error = p.error;
      ok(await s.from("videos").update(patch).eq("id", id), "markVideo");
    },
    async refundVideo(videoId) {
      const r = await s.rpc("refund_video", { p_video: videoId });
      return must(r, "refund_video") === true;
    },
    async addUploadStrike(userId) {
      return Number(must(await s.rpc("add_upload_strike", { p_user: userId }), "add_upload_strike"));
    },
    async listClipKeys(videoId) {
      const r = await s.from("moments").select("id, clip_key").eq("video_id", videoId);
      return must(r, "listClipKeys").map((m) => ({ clipId: m.id as string, key: m.clip_key as string }));
    },
    async listStuckVideos({ processingBefore, recordingBefore }) {
      const a = await s.from("videos").select("*").in("status", ["reserved", "recording"]).lt("updated_at", iso(recordingBefore));
      const b = await s.from("videos").select("*").in("status", ["uploading", "validating"]).lt("updated_at", iso(processingBefore));
      return [...must(a, "stuck a"), ...must(b, "stuck b")].map(toVideo);
    },

    async listOldRawClips(beforeMs) {
      const r = await s.from("moments").select("id, clip_key, videos!inner(created_at)").lt("videos.created_at", iso(beforeMs));
      return must(r, "listOldRawClips").map((m) => ({ momentId: m.id as string, key: m.clip_key as string }));
    },
    async deleteMoments(ids) {
      if (ids.length) ok(await s.from("moments").delete().in("id", ids), "deleteMoments");
    },
    async listOldTrialPreviews(beforeMs) {
      const r = await s.from("videos").select("id, preview_key").eq("is_trial", true).not("preview_key", "is", null).lt("created_at", iso(beforeMs));
      return must(r, "listOldTrialPreviews").map((v) => ({ videoId: v.id as string, key: v.preview_key as string }));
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

    async listRenewingSubs(fromMs, toMs) {
      const r = await s.from("subscriptions").select("id, user_id, plan, current_period_end, profiles!inner(email)").eq("status", "active").eq("cancel_at_period_end", false).gte("current_period_end", iso(fromMs)).lt("current_period_end", iso(toMs));
      return must(r, "listRenewingSubs").map((x) => ({
        subId: x.id as string, userId: x.user_id as string, email: (x.profiles as unknown as { email: string }).email, plan: x.plan as string, periodEnd: Date.parse(x.current_period_end as string),
      }));
    },
    async listRunwayGames() {
      // Only games that have posted or scheduled at least once: a brand-new game with no videos is not "out of runway".
      const r = await s.from("posts").select("status, slot_at, videos!inner(game_id, games!inner(name, user_id, profiles!inner(email)))").in("status", ["scheduled", "published"]);
      type G = { game_id: string; games: { name: string; user_id: string; profiles: { email: string } } };
      const byGame = new Map<string, { gameId: string; gameName: string; userId: string; email: string; lastSlotAt: number | null }>();
      for (const row of must(r, "listRunwayGames")) {
        const v = row.videos as unknown as G;
        const g = byGame.get(v.game_id) ?? { gameId: v.game_id, gameName: v.games.name, userId: v.games.user_id, email: v.games.profiles.email, lastSlotAt: null };
        if (row.status === "scheduled" && row.slot_at) g.lastSlotAt = Math.max(g.lastSlotAt ?? 0, Date.parse(row.slot_at as string));
        byGame.set(v.game_id, g);
      }
      return [...byGame.values()];
    },
    async getWeeklyTotals(sinceMs) {
      const r = await s.from("posts").select("user_id, title, profiles!inner(email), post_stats(checkpoint, metrics)").eq("status", "published").gte("slot_at", iso(sinceMs));
      const rank = { "24h": 0, "72h": 1, "7d": 2 } as Record<string, number>;
      const out = new Map<string, { userId: string; email: string; posts: number; views: number; likes: number; comments: number; shares: number; bestTitle: string | null; bestViews: number; scheduledNextWeek?: number }>();
      for (const p of must(r, "getWeeklyTotals")) {
        const stats = ((p.post_stats ?? []) as { checkpoint: string; metrics: Metrics }[]).sort((a, b) => rank[b.checkpoint]! - rank[a.checkpoint]!)[0]?.metrics;
        const t = out.get(p.user_id as string) ?? { userId: p.user_id as string, email: (p.profiles as unknown as { email: string }).email, posts: 0, views: 0, likes: 0, comments: 0, shares: 0, bestTitle: null, bestViews: 0 };
        t.posts++;
        t.views += stats?.views ?? 0; t.likes += stats?.likes ?? 0; t.comments += stats?.comments ?? 0; t.shares += stats?.shares ?? 0;
        if ((stats?.views ?? 0) > t.bestViews) { t.bestViews = stats!.views; t.bestTitle = (p.title as string | null) ?? null; }
        out.set(t.userId, t);
      }
      if (out.size) {
        const nowMs = now();
        const q = await s.from("posts").select("user_id").eq("status", "scheduled").gte("slot_at", iso(nowMs)).lt("slot_at", iso(nowMs + 7 * 86_400_000)).in("user_id", [...out.keys()]);
        for (const row of must(q, "weekly scheduled")) {
          const t = out.get(row.user_id as string);
          if (t) t.scheduledNextWeek = (t.scheduledNextWeek ?? 0) + 1;
        }
      }
      return [...out.values()];
    },
    async listNudgeTargets(sinceMs) {
      const out: NudgeTarget[] = [];
      // install: signed up, never linked a PC, never paid
      const a = await s.from("profiles").select("id, email, created_at, devices(id), subscriptions(id)").is("deleted_at", null).gte("created_at", iso(sinceMs));
      for (const p of must(a, "nudge install")) {
        if ((p.devices as unknown[]).length === 0 && (p.subscriptions as unknown[]).length === 0) out.push({ userId: p.id, email: p.email, step: "install", sinceMs: Date.parse(p.created_at as string) });
      }
      // first_video: linked a PC recently, has no video yet, never paid
      const b = await s.from("devices").select("user_id, created_at, profiles!inner(email, deleted_at)").gte("created_at", iso(sinceMs));
      const first = new Map<string, { email: string; at: number }>();
      for (const d of must(b, "nudge devices")) {
        const pr = d.profiles as unknown as { email: string; deleted_at: string | null };
        const at = Date.parse(d.created_at as string);
        if (!pr.deleted_at && at < (first.get(d.user_id as string)?.at ?? Infinity)) first.set(d.user_id as string, { email: pr.email, at });
      }
      if (first.size) {
        const ids = [...first.keys()];
        const [v, sub] = await Promise.all([s.from("videos").select("user_id").in("user_id", ids), s.from("subscriptions").select("user_id").in("user_id", ids)]);
        const skip = new Set([...must(v, "nudge videos"), ...must(sub, "nudge subs")].map((r) => r.user_id as string));
        for (const [userId, f] of first) if (!skip.has(userId)) out.push({ userId, email: f.email, step: "first_video", sinceMs: f.at });
      }
      return out;
    },
    async listUnpaidTrialVideos(fromMs, toMs) {
      const r = await s.from("videos").select("id, user_id, created_at, profiles!inner(email)").eq("is_trial", true).eq("status", "ready").not("preview_key", "is", null).gte("created_at", iso(fromMs)).lt("created_at", iso(toMs));
      const rows = must(r, "listUnpaidTrialVideos");
      if (!rows.length) return [];
      const paid = new Set(must(await s.from("subscriptions").select("user_id").in("user_id", rows.map((x) => x.user_id)), "unpaid subs").map((x) => x.user_id as string));
      return rows.filter((x) => !paid.has(x.user_id)).map((x) => ({ userId: x.user_id as string, email: (x.profiles as unknown as { email: string }).email, videoId: x.id as string, createdAt: Date.parse(x.created_at as string) }));
    },
    async listWinBackCandidates(fromMs, toMs) {
      const r = await s.from("subscriptions").select("user_id, profiles!inner(email, deleted_at)").eq("status", "canceled").gte("updated_at", iso(fromMs)).lt("updated_at", iso(toMs));
      const rows = must(r, "listWinBackCandidates").filter((x) => !(x.profiles as unknown as { deleted_at: string | null }).deleted_at);
      if (!rows.length) return [];
      const live = new Set(must(await s.from("subscriptions").select("user_id").in("user_id", rows.map((x) => x.user_id)).neq("status", "canceled"), "winback live").map((x) => x.user_id as string));
      const seen = new Set<string>();
      return rows.filter((x) => !live.has(x.user_id) && !seen.has(x.user_id) && seen.add(x.user_id)).map((x) => ({ userId: x.user_id as string, email: (x.profiles as unknown as { email: string }).email }));
    },
    async getAiSpendSince(sinceMs) {
      const r = await s.from("ai_usage").select("cost_usd").gte("created_at", iso(sinceMs));
      return must(r, "getAiSpendSince").reduce((sum, x) => sum + Number(x.cost_usd), 0);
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
  };
}

// ---------- Storage (R2) ----------
export function makeStorage(): Storage {
  let c: S3Client | null = null;
  const bucket = () => need("R2_BUCKET");
  const s3 = () =>
    (c ??= new S3Client({
      region: "auto",
      endpoint: `https://${need("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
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
    async validate(path) {
      const [p, v] = await Promise.all([probe(path), validateOutput(path)]);
      return { ok: v.ok, problems: v.problems, durationS: p.durationS };
    },
    async renderTrial({ recipe, clips, watermark, previewOut, masterOut }) {
      const r = parseRecipe(recipe);
      const info: Record<string, ClipInfo> = {};
      for (const c of clips) {
        const p = await probe(c.path);
        info[c.clipId] = { path: c.path, durationS: p.durationS, width: p.width, height: p.height, fps: p.fps, hasAudio: p.acodec !== "" };
      }
      // verify: EDITOR_FONT_PATH must point at a font file shipped with the jobs deploy (ffmpeg drawtext needs one).
      const assets = { fontPath: need("EDITOR_FONT_PATH"), musicPath: process.env.EDITOR_MUSIC_PATH, sfxPopPath: process.env.EDITOR_SFX_PATH };
      const plan = planEdit(r, info, assets, { endCard: true, watermark });
      await render(plan, previewOut, "preview");
      await render({ ...plan, watermark: undefined }, masterOut, "master");
      return { durationS: plan.totalS };
    },
  };
}

// ---------- Crypto, platforms, mail, brain ----------
export function makeCrypto(): Crypto {
  const keys: Record<number, Buffer> = {};
  for (const part of need("TOKEN_KEYS").split(",")) {
    const m = /^\s*(\d+):(.+)$/.exec(part);
    if (!m) throw new Error("TOKEN_KEYS must look like 1:base64,2:base64");
    keys[Number(m[1])] = parseKey(m[2]!);
  }
  const current = Math.max(...Object.keys(keys).map(Number));
  return { keyVersion: current, encrypt: (p) => encryptToken(p, { keys, current }), decrypt: (b) => decryptToken(b, keys) };
}

// Adapters are built lazily so a task that never posts to TikTok does not need TikTok keys.
export function makePlatforms(): Record<Platform, PlatformAdapter> {
  const lazy = (mk: () => PlatformAdapter): PlatformAdapter => {
    let a: PlatformAdapter | null = null;
    const get = () => (a ??= mk());
    return {
      get platform() { return get().platform; },
      refresh: (t) => get().refresh(t),
      publish: (i) => get().publish(i),
      checkStatus: (t, id) => {
        const f = get().checkStatus;
        if (!f) throw new Error("checkStatus not supported");
        return f.call(get(), t, id);
      },
      stats: (t, id) => get().stats(t, id),
      revoke: (t) => get().revoke(t),
    };
  };
  const yt = lazy(() => createYouTube({ clientId: need("GOOGLE_YT_CLIENT_ID"), clientSecret: need("GOOGLE_YT_CLIENT_SECRET") }));
  const tt = lazy(() => createTikTok({ clientKey: need("TIKTOK_CLIENT_KEY"), clientSecret: need("TIKTOK_CLIENT_SECRET") }));
  const ig = lazy(() => createInstagram());
  // Only TikTok and Instagram have async status; keep checkStatus undefined on YouTube so the logic skips it.
  return { youtube: { ...yt, checkStatus: undefined }, tiktok: tt, instagram: ig };
}

export function makeSendEmail(): Deps["sendEmail"] {
  const key = process.env.RESEND_API_KEY;
  const mailer = createMailer({ resend: key ? new Resend(key) : null, from: process.env.EMAIL_FROM ?? "BloxReel <hello@mail.bloxreel.test>" });
  return async (template, to, data) => {
    // Templates are chosen by our own jobs; props are checked by the template's own types at the call site in the logic files.
    const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3100";
    const props = toTemplateProps(template, data as Record<string, unknown>, site);
    const r = await (mailer.send as (t: string, to: string, p: object) => ReturnType<typeof mailer.send>)(template, to, props);
    if (!r.ok) throw new Error(`email ${template} failed: ${r.reason}`);
  };
}

export function makeBrain(s: SupabaseClient): Brain {
  return {
    async writePostCopy(videoId) {
      const key = process.env.ANTHROPIC_API_KEY;
      if (!key) return; // no key: posts keep their draft copy, the user edits it on the approve screen
      const q = await s.from("videos").select("user_id, recipe, games(profile)").eq("id", videoId).maybeSingle();
      ok(q, "writePostCopy video");
      const v = q.data as { user_id: string; recipe: unknown; games: { profile: unknown } | null } | null;
      if (!v?.recipe) return;
      const brain = createBrain({
        client: new Anthropic({ apiKey: key }),
        onUsage: (u) => void s.from("ai_usage").insert({ user_id: v.user_id, video_id: videoId, provider: "anthropic", model: u.call, tokens_in: u.inputTokens, tokens_out: u.outputTokens, cost_usd: u.costUsd }),
      });
      const game = v.games?.profile;
      const c = await brain.writeCaptions({ game: (game ?? { name: "", genre: "", description: "", mechanics: [], currencies: [], rarityWords: [] }) as never, recipe: parseRecipe(v.recipe) });
      const copy = { youtube: { title: c.youtube.title, caption: c.youtube.description }, tiktok: { title: null, caption: c.tiktok.caption }, instagram: { title: null, caption: c.instagram.caption } };
      for (const p of ["youtube", "tiktok", "instagram"] as const) {
        ok(await s.from("posts").update({ title: copy[p].title, caption: copy[p].caption, hashtags: c.hashtags }).eq("video_id", videoId).eq("platform", p), "writePostCopy update");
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
    dailySpendAlertUsd: Number(process.env.AI_DAILY_ALERT_USD ?? 0),
    opsEmails: (process.env.OPS_EMAILS ?? "").split(",").map((x) => x.trim()).filter(Boolean),
  };
  return {
    db: makeDb(s), storage: makeStorage(), media: makeMedia(), platforms: makePlatforms(), crypto: makeCrypto(),
    sendEmail: makeSendEmail(), brain: makeBrain(s), logger, config, now: Date.now,
  };
}
