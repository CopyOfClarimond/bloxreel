import { caption } from "./caption";
import { errorFromResponse, PlatformError, request } from "./http";
import type { BaseConfig, Metrics, PlatformAdapter, PublishInput, StatusResult, Tokens, VideoInput } from "./types";

export interface TikTokConfig extends BaseConfig {
  clientKey: string;
  clientSecret: string;
}

export interface CreatorInfo {
  creator_username: string;
  creator_nickname: string;
  creator_avatar_url: string;
  privacy_level_options: string[];
  comment_disabled: boolean;
  duet_disabled: boolean;
  stitch_disabled: boolean;
  max_video_post_duration_sec: number;
}

const BASE = "https://open.tiktokapis.com";
const MB = 1_000_000;
const DEFAULT_CHUNK = 10 * MB;
const MAX_SIZE = 4 * 1000 * MB; // verify: 4 GB file limit

export interface ChunkPlan {
  chunkSize: number;
  totalChunks: number;
  /** [start, end) byte ranges */
  ranges: [number, number][];
}

/** <5 MB or too small for two 5 MB+ chunks: one chunk. Otherwise 10 MB chunks, last one absorbs the remainder. */
export function tiktokChunks(size: number): ChunkPlan {
  if (!Number.isInteger(size) || size <= 0 || size > MAX_SIZE) {
    throw new PlatformError("invalid", "tiktok", "video size out of range");
  }
  const total = Math.max(1, Math.floor(size / DEFAULT_CHUNK));
  const chunkSize = total === 1 ? size : DEFAULT_CHUNK;
  const ranges: [number, number][] = [];
  for (let i = 0; i < total; i++) ranges.push([i * chunkSize, i === total - 1 ? size : (i + 1) * chunkSize]);
  return { chunkSize, totalChunks: total, ranges };
}

export interface TikTokAdapter extends PlatformAdapter {
  creatorInfo(tokens: Tokens): Promise<CreatorInfo>;
  /** Draft upload: the creator finishes the post in the TikTok app. */
  inboxUpload(input: Pick<PublishInput, "tokens" | "video">): Promise<{ platformPostId: string; status: "processing" }>;
}

export function createTikTok(cfg: TikTokConfig): TikTokAdapter {
  const http = (url: string, init: RequestInit, t?: Tokens) =>
    request(url, init, {
      platform: "tiktok",
      fetch: cfg.fetch,
      sleep: cfg.sleep,
      secrets: [t?.accessToken, t?.refreshToken, cfg.clientSecret],
    });
  const headers = (t: Tokens) => ({ authorization: `Bearer ${t.accessToken}`, "content-type": "application/json; charset=UTF-8" });

  // TikTok answers 200 with error.code != "ok" in some failures, so check the body too.
  async function api<T>(path: string, t: Tokens, body?: unknown): Promise<T> {
    const res = await http(`${BASE}${path}`, { method: "POST", headers: headers(t), body: body === undefined ? undefined : JSON.stringify(body) }, t);
    const j = (await res.json()) as { data?: T; error?: { code?: string } };
    if (j.error?.code && j.error.code !== "ok") throw errorFromResponse("tiktok", 400, j, [t.accessToken, t.refreshToken, cfg.clientSecret]);
    return j.data as T;
  }

  async function upload(t: Tokens, video: VideoInput, uploadUrl: string) {
    if (!video.read) throw new PlatformError("invalid", "tiktok", "video.read required");
    const plan = tiktokChunks(video.sizeBytes);
    for (const [start, end] of plan.ranges) {
      await http(
        uploadUrl,
        {
          method: "PUT",
          headers: { "content-type": "video/mp4", "content-range": `bytes ${start}-${end - 1}/${video.sizeBytes}` },
          body: new Uint8Array(await video.read(start, end)), // copy onto a plain ArrayBuffer (fetch BodyInit type)
        },
        t,
      );
    }
  }

  const sourceInfo = (video: VideoInput) => {
    const p = tiktokChunks(video.sizeBytes);
    return { source: "FILE_UPLOAD", video_size: video.sizeBytes, chunk_size: p.chunkSize, total_chunk_count: p.totalChunks };
  };

  const creatorInfo = (t: Tokens) => api<CreatorInfo>("/v2/post/publish/creator_info/query/", t);

  return {
    platform: "tiktok",
    creatorInfo,

    async refresh(tokens) {
      if (!tokens.refreshToken) throw new PlatformError("auth", "tiktok", "no refresh token");
      const res = await http(`${BASE}/v2/oauth/token/`, {
        method: "POST",
        body: new URLSearchParams({
          client_key: cfg.clientKey,
          client_secret: cfg.clientSecret,
          grant_type: "refresh_token",
          refresh_token: tokens.refreshToken,
        }),
      }, tokens);
      const j = (await res.json()) as { access_token: string; refresh_token: string; expires_in: number };
      // TikTok may rotate the refresh token: always store the new one.
      return { ...tokens, accessToken: j.access_token, refreshToken: j.refresh_token ?? tokens.refreshToken, expiresAt: Date.now() + j.expires_in * 1000 };
    },

    async publish({ tokens, video, meta, opts }) {
      // No default privacy: the user must pick (TikTok UX rule). Fail before any network call.
      if (!opts?.privacy) throw new PlatformError("invalid", "tiktok", "privacy_level required");
      const info = await creatorInfo(tokens);
      if (!info.privacy_level_options.includes(opts.privacy)) throw new PlatformError("invalid", "tiktok", "privacy_level not allowed for this creator");
      if (video.durationS > info.max_video_post_duration_sec) throw new PlatformError("invalid", "tiktok", "video longer than creator max duration");

      const init = await api<{ publish_id: string; upload_url: string }>("/v2/post/publish/video/init/", tokens, {
        post_info: {
          title: caption(meta, 2200),
          privacy_level: opts.privacy,
          disable_comment: !!opts.disableComment || info.comment_disabled,
          disable_duet: !!opts.disableDuet || info.duet_disabled,
          disable_stitch: !!opts.disableStitch || info.stitch_disabled,
          brand_content_toggle: !!opts.brandContent,
          brand_organic_toggle: !!opts.brandOrganic,
          is_aigc: !!meta.isAi, // verify: is_aigc field availability
        },
        source_info: sourceInfo(video),
      });
      await upload(tokens, video, init.upload_url);
      return { platformPostId: init.publish_id, status: "processing" };
    },

    async inboxUpload({ tokens, video }) {
      const init = await api<{ publish_id: string; upload_url: string }>("/v2/post/publish/inbox/video/init/", tokens, {
        source_info: sourceInfo(video),
      });
      await upload(tokens, video, init.upload_url);
      return { platformPostId: init.publish_id, status: "processing" };
    },

    async checkStatus(tokens, publishId): Promise<StatusResult> {
      const d = await api<{ status: string; fail_reason?: string; publicaly_available_post_id?: (string | number)[] }>(
        "/v2/post/publish/status/fetch/",
        tokens,
        { publish_id: publishId },
      );
      // "publicaly" is TikTok's own spelling.
      const vid = d.publicaly_available_post_id?.[0];
      if (d.status === "PUBLISH_COMPLETE") return { status: "published", platformPostId: vid != null ? String(vid) : undefined };
      if (d.status === "FAILED") return { status: "failed", reason: d.fail_reason };
      return { status: "processing" };
    },

    // Needs the public video id from checkStatus, not the publish_id.
    async stats(tokens, videoId) {
      const fields = "id,like_count,comment_count,share_count,view_count";
      const res = await http(`${BASE}/v2/video/query/?fields=${fields}`, {
        method: "POST",
        headers: headers(tokens),
        body: JSON.stringify({ filters: { video_ids: [videoId] } }),
      }, tokens);
      const v = ((await res.json()) as any).data?.videos?.[0] ?? {};
      const m: Metrics = { views: v.view_count ?? 0, likes: v.like_count ?? 0, comments: v.comment_count ?? 0, shares: v.share_count ?? 0 };
      return m; // avg watch time is not in the public API
    },

    async revoke(tokens) {
      await http(`${BASE}/v2/oauth/revoke/`, {
        method: "POST",
        body: new URLSearchParams({ client_key: cfg.clientKey, client_secret: cfg.clientSecret, token: tokens.accessToken }),
      }, tokens);
    },
  };
}
