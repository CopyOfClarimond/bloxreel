import { createHmac, timingSafeEqual } from "node:crypto";
import { caption } from "./caption";
import { PlatformError, request, type Source } from "./http";
import type { BaseConfig, Metrics, Platform, PlatformAdapter, PublishInput, StatusResult } from "./types";

// All posting, account connecting, status and stats go through Zernio (PLAN.md Decisions, 2026-12-11).
// Docs index: https://docs.zernio.com/llms.txt (the docs mix v1 and v2 paths; this file uses v2).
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
  /** One Zernio profile per user. Same externalId within 24 h returns the same profile (idempotent). */
  createProfile(externalId: string): Promise<{ id: string }>;
  createConnection(a: { platform: Platform; profileId: string; redirectUrl: string }): Promise<{ id: string; authUrl: string }>;
  listAccounts(profileId: string, platform?: Platform): Promise<ZernioAccount[]>;
  deleteAccount(accountId: string): Promise<void>;
  deleteProfile(profileId: string): Promise<void>;
  adapter(platform: Platform): PlatformAdapter;
}

const CAPTION_MAX: Record<Platform, number> = { tiktok: 2200, instagram: 2200, youtube: 5000 };

// verify: https://docs.zernio.com/v2/posts/create-post.md (v2 per-destination `platformOptions`; platform pages
// still show the older tiktokSettings / platformSpecificData names, field names below follow those pages)
export function platformOptions(platform: Platform, i: Pick<PublishInput, "meta" | "opts">): Record<string, unknown> | undefined {
  const { meta, opts } = i;
  if (platform === "tiktok") {
    // verify: https://docs.zernio.com/platforms/tiktok/fields.md
    // No default privacy: the user must pick (TikTok UX rule). Fail before any network call.
    if (!opts?.privacy) throw new PlatformError("invalid", "tiktok", "privacy_level required");
    return {
      privacy_level: opts.privacy,
      allow_comment: !opts.disableComment,
      allow_duet: !opts.disableDuet,
      allow_stitch: !opts.disableStitch,
      content_preview_confirmed: true,
      express_consent_given: true,
      media_type: "video",
      video_made_with_ai: !!meta.isAi,
      commercialContentType: opts.brandContent ? "brand_content" : opts.brandOrganic ? "brand_organic" : "none",
      ...(opts.brandContent && opts.brandOrganic ? { isBrandOrganicPost: true, brandPartnerPromote: true } : {}),
    };
  }
  if (platform === "youtube") {
    // verify: https://docs.zernio.com/platforms/youtube/posts.md (Shorts are detected by YouTube: vertical, <= 3 min)
    return {
      title: meta.title.slice(0, 100),
      visibility: opts?.privacy ?? "public",
      madeForKids: false,
      containsSyntheticMedia: !!meta.isAi,
      categoryId: opts?.categoryId ?? "20", // 20 = Gaming
    };
  }
  return undefined; // verify: https://docs.zernio.com/platforms/instagram/posts.md (a single video always becomes a Reel)
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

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
      // verify: https://docs.zernio.com/v2/profiles/create-profile.md (name unique per team; 403 usage_limit_reached at the plan limit)
      const j = await call("zernio", "POST", "/profiles", { name: `user-${externalId}`, externalId }, `profile-${externalId}`);
      if (!j.id) throw new PlatformError("unknown", "zernio", "profile created without id");
      return { id: String(j.id) };
    },

    async createConnection(a) {
      // verify: https://docs.zernio.com/v2/connections/create-connection.md (OAuth platforms answer awaiting_authorization + authUrl, valid 3 h)
      const j = await call(a.platform, "POST", "/connections", a);
      if (!j.authUrl) throw new PlatformError("unknown", a.platform, "no authUrl");
      return { id: String(j.id), authUrl: String(j.authUrl) };
    },

    async listAccounts(profileId, platform) {
      // verify: https://docs.zernio.com/v2/accounts/list-accounts.md
      const q = new URLSearchParams({ profileId, limit: "100", ...(platform ? { platform } : {}) });
      const j = await call("zernio", "GET", `/accounts?${q}`);
      return ((j.data ?? []) as ZernioAccount[]).map((a) => ({ id: String(a.id), platform: a.platform, platformUserId: String(a.platformUserId), username: String(a.username ?? ""), status: a.status }));
    },

    async deleteAccount(accountId) {
      // verify: https://docs.zernio.com/v2/accounts/delete-account.md (202; purge=true skips the 1 h grace and deletes data now; 404 = already gone)
      try {
        await call("zernio", "DELETE", `/accounts/${encodeURIComponent(accountId)}?purge=true`);
      } catch (e) {
        if (!(e instanceof PlatformError && e.status === 404)) throw e;
      }
    },

    async deleteProfile(profileId) {
      // verify: https://docs.zernio.com/v2/profiles/delete-profile.md (404 = already gone)
      try {
        await call("zernio", "DELETE", `/profiles/${encodeURIComponent(profileId)}`);
      } catch (e) {
        if (!(e instanceof PlatformError && e.status === 404)) throw e;
      }
    },

    adapter(platform) {
      return {
        platform,

        async publish(i) {
          const options = platformOptions(platform, i);
          // verify: https://docs.zernio.com/v2/posts/create-post.md (201/202, id in `id`; mediaItems take public https URLs;
          // same content to the same account within 24 h is 409 duplicate_content)
          const j = await call(
            platform,
            "POST",
            "/posts",
            {
              content: caption(i.meta, CAPTION_MAX[platform]),
              ...(platform === "youtube" && i.meta.tags?.length ? { tags: i.meta.tags } : {}),
              mediaItems: [{ type: "video", url: i.videoUrl }],
              publishNow: true,
              platforms: [{ platform, accountId: i.accountId, ...(options ? { platformOptions: options } : {}) }],
            },
            i.idempotencyKey,
          );
          if (!j.id) throw new PlatformError("unknown", platform, "post created without id");
          return { platformPostId: String(j.id), status: "processing" };
        },

        async checkStatus(postId): Promise<StatusResult> {
          // verify: https://docs.zernio.com/v2/posts/get-post.md (top-level status; platforms[] legs with status + error)
          const j = await call(platform, "GET", `/posts/${encodeURIComponent(postId)}`);
          const leg = ((j.platforms ?? []) as any[]).find((l) => l.platform === platform) ?? {}; // eslint-disable-line @typescript-eslint/no-explicit-any
          const s: string = leg.status ?? j.status;
          if (s === "published") return { status: "published" };
          if (s === "failed" || s === "cancelled") {
            const err = leg.error;
            return { status: "failed", reason: typeof err === "string" ? err : (err?.message ?? "platform rejected the video") };
          }
          return { status: "processing" };
        },

        async stats(postId): Promise<Metrics> {
          // verify: https://docs.zernio.com/v2/metrics/get-post-metrics.md (metric names: GET /metrics/catalog?entity=posts; null = not reported)
          const j = await call(platform, "GET", `/metrics/posts?postId=${encodeURIComponent(postId)}`);
          const row = j.data?.[0];
          if (!row?.metrics || row.syncStatus === "pending") throw new PlatformError("transient", platform, "no metrics yet");
          const m = row.metrics;
          const out: Metrics = { views: num(m.views), likes: num(m.likes), comments: num(m.comments), shares: num(m.shares) };
          if (m.saves != null) out.saves = num(m.saves);
          if (m.watchSeconds != null) out.avgViewDurationS = num(m.watchSeconds);
          return out;
        },
      };
    },
  };
}

/** verify: https://docs.zernio.com/webhooks.md : X-Zernio-Signature = lowercase hex HMAC-SHA256 of the raw body, keyed with the webhook secret. */
export function verifyZernioSignature(rawBody: string, header: string | null | undefined, secret: string): boolean {
  if (!header) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("hex"));
  const got = Buffer.from(header.trim().toLowerCase());
  return want.length === got.length && timingSafeEqual(want, got);
}
