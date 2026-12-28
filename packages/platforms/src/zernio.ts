import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { caption } from "./caption";
import { PlatformError, request, type Source } from "./http";
import type { BaseConfig, Metrics, Platform, PlatformAdapter, PublishInput, StatsContext, StatusResult } from "./types";

// All posting, account connecting, status and stats go through Zernio (PLAN.md Decisions, 2026-12-11).
// Docs index: https://docs.zernio.com/llms.txt (the docs mix v1 and v2; this file uses v2). Spec: https://zernio.com/openapi-v2.json
export interface ZernioConfig extends BaseConfig {
  apiKey: string;
  /** Default https://api.zernio.com/v2 */
  baseUrl?: string;
}

export interface ZernioAccount {
  id: string;
  platform: Platform;
  platformUserId: string;
  username: string;
  status: "connected" | "disconnected" | "parked";
}

export interface ZernioClient {
  /** One Zernio profile per user. The same externalId always returns the same profile. */
  createProfile(externalId: string): Promise<{ id: string }>;
  createConnection(a: { platform: Platform; profileId: string; redirectUrl: string }): Promise<{ id: string; authUrl: string }>;
  listAccounts(profileId: string, platform?: Platform): Promise<ZernioAccount[]>;
  deleteAccount(accountId: string): Promise<void>;
  deleteProfile(profileId: string): Promise<void>;
  adapter(platform: Platform): PlatformAdapter;
}

const CAPTION_MAX: Record<Platform, number> = { tiktok: 2200, instagram: 2200, youtube: 5000 };

// v2 answers 400 to any option name it does not know. Names: TikTok/YouTube/InstagramPlatformOptions in the v2 spec.
export function platformOptions(platform: Platform, i: Pick<PublishInput, "meta" | "opts">): Record<string, unknown> | undefined {
  const { meta, opts } = i;
  if (platform === "tiktok") {
    // No default privacy: the user must pick (TikTok UX rule). Fail before any network call.
    if (!opts?.privacy) throw new PlatformError("invalid", "tiktok", "privacyLevel required");
    return {
      privacyLevel: opts.privacy,
      allowComment: !opts.disableComment,
      allowDuet: !opts.disableDuet,
      allowStitch: !opts.disableStitch,
      contentPreviewConfirmed: true,
      expressConsentGiven: true,
      videoMadeWithAi: !!meta.isAi,
      commercialContentType: opts.brandContent ? "brand_content" : opts.brandOrganic ? "brand_organic" : "none",
      ...(opts.brandContent && opts.brandOrganic ? { isBrandOrganicPost: true, brandPartnerPromote: true } : {}),
    };
  }
  if (platform === "youtube") {
    // Vertical and <= 3 min is published as a Short, with no flag.
    return {
      title: meta.title.slice(0, 100),
      visibility: opts?.privacy ?? "public",
      madeForKids: false,
      containsSyntheticMedia: !!meta.isAi,
      categoryId: opts?.categoryId ?? "20", // 20 = Gaming
    };
  }
  return meta.isAi ? { isAiGenerated: true } : undefined; // a single video always becomes a Reel
}

const opt = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const num = (v: unknown) => opt(v) ?? 0;
/** Zero means "no data yet" for values a watched video cannot have at 0. */
const pos = (v: unknown) => opt(v) || undefined;
const round = (v: number) => Math.round(v * 100) / 100;
const DAY = 86_400_000;

type Row = { date?: string | null; dimension?: string | null; metrics?: Record<string, number | null> };

// verify: breakdown units. v2 says "in percent", v1 said 0 to 1, so the total decides (a full split adds up to 1 or to 100).
function sourcesPct(b: Record<string, number> | null | undefined): Record<string, number> | undefined {
  const all = Object.entries(b ?? {}).filter(([, v]) => opt(v) !== undefined);
  const total = all.reduce((n, [, v]) => n + v, 0);
  if (!total) return undefined;
  return Object.fromEntries(all.map(([k, v]) => [k, round(total <= 1.5 ? v * 100 : v)]));
}

// verify: same unit question for the TikTok curve ({"0": 1, "3": 0.62} in v1).
function tiktokCurve(b: Record<string, number> | null | undefined): Metrics["retention"] {
  const all = Object.entries(b ?? {}).filter(([s, v]) => Number.isFinite(Number(s)) && opt(v) !== undefined);
  const max = Math.max(0, ...all.map(([, v]) => v));
  if (!max) return undefined;
  return all.map(([s, v]) => ({ s: Number(s), pct: round(max <= 1.5 ? v * 100 : v) })).sort((x, y) => x.s - y.s);
}

// verify: metric name audienceWatchRatio (YouTube's own; v2 prints no retention example). Can pass 1 on loops, never clamp.
function youtubeCurve(rows: Row[], durationS: number): Metrics["retention"] {
  const out = rows.flatMap((r) => {
    const at = Number(r.dimension);
    const ratio = opt(r.metrics?.audienceWatchRatio);
    return at > 0 && ratio !== undefined ? [{ s: round(at * durationS), pct: round(ratio * 100) }] : [];
  });
  return out.some((p) => p.pct > 0) ? out.sort((x, y) => x.s - y.s) : undefined;
}

// verify: which metrics the daily read returns by default (names below are YouTube's own).
function youtubeDays(rows: Row[]): Partial<Metrics> {
  const has = (k: string) => rows.filter((r) => opt(r.metrics?.[k]) !== undefined);
  const sum = (k: string) => (has(k).length ? has(k).reduce((n, r) => n + num(r.metrics![k]), 0) : undefined);
  // A day with 1 view must not weigh as much as a day with 1,000.
  const avg = (k: string) => {
    const views = has(k).reduce((n, r) => n + num(r.metrics!.views), 0);
    return views ? pos(round(has(k).reduce((n, r) => n + num(r.metrics![k]) * num(r.metrics!.views), 0) / views)) : undefined;
  };
  return { shares: sum("shares"), followsGained: sum("subscribersGained"), avgViewDurationS: avg("averageViewDuration"), avgViewPct: avg("averageViewPercentage") };
}

const isEmpty = (v: unknown) => v == null || (typeof v === "object" && Object.keys(v).length === 0);

/** Newer numbers win, but an empty value never overwrites a stored one (platforms stop sending deep stats for older posts). */
export function mergeMetrics(old: Metrics | null | undefined, next: Metrics): Metrics {
  return { ...old, ...Object.fromEntries(Object.entries(next).filter(([, v]) => !isEmpty(v))) } as Metrics;
}

export function createZernio(cfg: ZernioConfig): ZernioClient {
  const base = cfg.baseUrl ?? "https://api.zernio.com/v2";
  const call = async (source: Source, method: string, path: string, body?: unknown, idempotencyKey?: string): Promise<any> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const res = await request(
      `${base}${path}`,
      {
        method,
        headers: {
          authorization: `Bearer ${cfg.apiKey}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      { platform: source, fetch: cfg.fetch, sleep: cfg.sleep, secrets: [cfg.apiKey] },
    );
    return res.status === 204 ? {} : res.json().catch(() => ({}));
  };

  return {
    async createProfile(externalId) {
      // https://docs.zernio.com/v2/profiles/create-profile.md (name unique per team; 403 usage_limit_reached at the plan limit)
      const j = await call("zernio", "POST", "/profiles", { name: `user-${externalId}`, externalId }, `profile-${externalId}`).catch(async (e) => {
        // The key replays for 24 h only; later the profile itself is in the way.
        if (!(e instanceof PlatformError && e.code === "profile_external_id_conflict")) throw e;
        const found = await call("zernio", "GET", `/profiles?externalId=${encodeURIComponent(externalId)}`);
        if (!found.data?.[0]) throw e;
        return found.data[0];
      });
      if (!j.id) throw new PlatformError("unknown", "zernio", "profile created without id");
      return { id: String(j.id) };
    },

    async createConnection(a) {
      // https://docs.zernio.com/v2/connections/create-connection.md (OAuth platforms answer awaiting_authorization + authUrl, valid 3 h)
      const j = await call(a.platform, "POST", "/connections", a, randomUUID());
      if (!j.authUrl) throw new PlatformError("unknown", a.platform, "no authUrl");
      return { id: String(j.id), authUrl: String(j.authUrl) };
    },

    async listAccounts(profileId, platform) {
      // https://docs.zernio.com/v2/accounts/list-accounts.md (needsReconnection: the login is dead although status still says connected)
      const q = new URLSearchParams({ profileId, limit: "100", ...(platform ? { platform } : {}) });
      const j = await call("zernio", "GET", `/accounts?${q}`);
      return ((j.data ?? []) as (ZernioAccount & { needsReconnection?: boolean })[]).map((a) => ({ id: String(a.id), platform: a.platform, platformUserId: String(a.platformUserId), username: String(a.username ?? ""), status: a.needsReconnection ? "disconnected" : a.status }));
    },

    async deleteAccount(accountId) {
      // https://docs.zernio.com/v2/accounts/delete-account.md (202; purge=true skips the 1 h grace and deletes data now; 404 = already gone).
      // Random key: a fixed one would replay the old answer, and delete nothing, if the account is reconnected and removed again within 24 h.
      try {
        await call("zernio", "DELETE", `/accounts/${encodeURIComponent(accountId)}?purge=true`, undefined, randomUUID());
      } catch (e) {
        if (!(e instanceof PlatformError && e.status === 404)) throw e;
      }
    },

    async deleteProfile(profileId) {
      // https://docs.zernio.com/v2/profiles/delete-profile.md (202 starts a job; 404 = already gone; 409 while it still has active accounts)
      try {
        await call("zernio", "DELETE", `/profiles/${encodeURIComponent(profileId)}`, undefined, randomUUID());
      } catch (e) {
        if (!(e instanceof PlatformError && e.status === 404)) throw e;
      }
    },

    adapter(platform) {
      // A post as Zernio answers it: top-level status, platforms[] legs with status + error.
      const statusOf = (j: any): StatusResult => { // eslint-disable-line @typescript-eslint/no-explicit-any
        const leg = ((j.platforms ?? []) as any[]).find((l) => l.platform === platform) ?? {}; // eslint-disable-line @typescript-eslint/no-explicit-any
        const s: string = leg.status ?? j.status;
        if (s === "published") return { status: "published" };
        if (s === "failed" || s === "cancelled") {
          const err = leg.error;
          return { status: "failed", reason: typeof err === "string" ? err : (err?.message ?? "platform rejected the video") };
        }
        return { status: "processing" };
      };
      return {
        platform,

        async publish(i) {
          const options = platformOptions(platform, i);
          // https://docs.zernio.com/v2/posts/create-post.md (201/202, id in `id`; mediaItems take public https URLs)
          const j = await call(
            platform,
            "POST",
            "/posts",
            {
              externalId: i.idempotencyKey,
              content: caption(i.meta, CAPTION_MAX[platform]),
              ...(platform === "youtube" && i.meta.tags?.length ? { tags: i.meta.tags } : {}),
              mediaItems: [{ type: "video", url: i.videoUrl }],
              publishNow: true,
              platforms: [{ platform, accountId: i.accountId, ...(options ? { platformOptions: options } : {}) }],
            },
            i.idempotencyKey,
          ).catch(async (e) => {
            // A retry signs the video URL again, so the body differs: 422 idempotency_key_reused. The same content within 24 h: 409 duplicate_content.
            // Either way our first try may have gone through, so look for it before failing.
            const reused = e instanceof PlatformError && e.code === "idempotency_key_reused";
            if (!reused && !(e instanceof PlatformError && e.code === "duplicate_content")) throw e;
            const found = await call(platform, "GET", `/posts?externalId=${encodeURIComponent(i.idempotencyKey)}`);
            if (found.data?.[0]) return found.data[0];
            // A used key means the post exists: not listed yet, so let the job try again instead of failing the post.
            throw reused ? new PlatformError("transient", platform, "post already sent, not listed yet", e.status, e.code) : e;
          });
          if (!j.id) throw new PlatformError("unknown", platform, "post created without id");
          return { platformPostId: String(j.id), status: "processing" };
        },

        async checkStatus(postId): Promise<StatusResult> {
          // https://docs.zernio.com/v2/posts/get-post.md (top-level status; platforms[] legs with status + error)
          const j = await call(platform, "GET", `/posts/${encodeURIComponent(postId)}`);
          return statusOf(j);
        },

        async find(idempotencyKey) {
          // As publish above: it is the post's externalId too.
          const found = await call(platform, "GET", `/posts?externalId=${encodeURIComponent(idempotencyKey)}`);
          const j = found.data?.[0];
          return j ? { platformPostId: String(j.id), ...statusOf(j) } : null;
        },

        async cancel(postId) {
          // verify: DELETE /v2/posts/{id} takes a queued post back and refuses a published one (404 = already gone).
          try {
            await call(platform, "DELETE", `/posts/${encodeURIComponent(postId)}`, undefined, randomUUID());
          } catch (e) {
            if (!(e instanceof PlatformError && e.status === 404)) throw e;
          }
        },

        async stats(postId, ctx?: StatsContext): Promise<Metrics> {
          // https://docs.zernio.com/v2/metrics/get-post-metrics.md (null = not reported)
          const read = (include: string) => call(platform, "GET", `/metrics/posts?postId=${encodeURIComponent(postId)}&include=${include}`);
          const j = platform === "tiktok" ? await read("post,retentionCurve,impressionSources").catch(() => read("post")) : await read("post");
          const row = j.data?.[0];
          if (!row?.metrics || row.syncStatus !== "synced") throw new PlatformError("transient", platform, "no metrics yet");
          const m = row.metrics;
          const durationS = ctx?.durationS || pos(row.post?.videoDurationSeconds);
          const out: Metrics = {
            views: num(m.views), likes: num(m.likes), comments: num(m.comments),
            shares: opt(m.shares), saves: opt(m.saves), reach: pos(m.reach), followsGained: opt(m.follows), skipPct: opt(m.skipRate),
          };
          // verify: milliseconds (v1 docs; v2 gives the unit only in GET /metrics/catalog)
          const watchMs = pos(m.averageWatchTime);
          if (watchMs) {
            out.avgViewDurationS = round(watchMs / 1000);
            if (durationS) out.avgViewPct = round(watchMs / 10 / durationS);
          }
          if (platform === "tiktok") {
            out.retention = tiktokCurve(row.breakdowns?.retentionCurve);
            out.trafficSources = sourcesPct(row.breakdowns?.impressionSources);
            // verify: 0 to 1 (v1 docs)
            const done = opt(m.completionRate);
            if (done !== undefined) out.completionPct = round(done <= 1 ? done * 100 : done);
            // TikTok sends zeros until the deep stats are ready (24-48 h), and again once the post goes quiet.
            if (!out.retention && !done) {
              for (const k of ["completionPct", "saves", "followsGained"] as const) if (!out[k]) delete out[k];
            }
          }
          // YouTube runs 2 to 3 days behind, so nothing to read before day 3 and nothing new after day 10.
          if (platform === "youtube" && ctx && ctx.ageMs >= 3 * DAY && ctx.ageMs <= 10 * DAY && row.platformPostId) {
            // https://docs.zernio.com/v2/metrics/get-insights-metrics.md
            const insights = (q: Record<string, string>) =>
              call(platform, "GET", `/metrics/insights?${new URLSearchParams({ accountId: ctx.accountId, platformPostId: String(row.platformPostId), ...q })}`);
            // YouTube counts days in Pacific time, which can be the day before the UTC date.
            const from = row.publishedAt ? { fromDate: new Date(Date.parse(row.publishedAt) - DAY).toISOString().slice(0, 10) } : undefined;
            // allSettled: a failed insights read keeps the numbers above.
            const [curve, days] = await Promise.allSettled([insights({ groupBy: "retention" }), insights({ granularity: "day", ...from })]);
            if (curve.status === "fulfilled") {
              const length = durationS || pos(curve.value.meta?.video?.durationSeconds);
              if (length) out.retention = youtubeCurve(curve.value.data ?? [], length);
            }
            if (days.status === "fulfilled") return mergeMetrics(out, youtubeDays(days.value.data ?? []) as Metrics);
          }
          return out;
        },
      };
    },
  };
}

const WEBHOOK_TOLERANCE_S = 300;

/**
 * Standard Webhooks, as sent by webhooks made with POST /v2/webhooks (https://docs.zernio.com/webhooks.md):
 * webhook-signature = "v1," + base64 HMAC-SHA256 of `{webhook-id}.{webhook-timestamp}.{rawBody}`, keyed with the decoded part after `whsec_`.
 * Older than 5 min = replay, refused. Zernio's own retries carry a fresh timestamp.
 */
export function verifyZernioSignature(rawBody: string, headers: Headers, secret: string, nowMs = Date.now()): boolean {
  const id = headers.get("webhook-id");
  const ts = headers.get("webhook-timestamp");
  const sigs = headers.get("webhook-signature");
  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : "", "base64");
  if (!id || !ts || !sigs || !key.length) return false;
  if (!(Math.abs(nowMs / 1000 - Number(ts)) <= WEBHOOK_TOLERANCE_S)) return false;
  const want = Buffer.from(`v1,${createHmac("sha256", key).update(`${id}.${ts}.${rawBody}`).digest("base64")}`);
  // The header may list several signatures, separated by spaces.
  return sigs.split(" ").some((s) => {
    const got = Buffer.from(s);
    return want.length === got.length && timingSafeEqual(want, got);
  });
}
