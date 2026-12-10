import { PlatformError, request } from "./http";
import type { BaseConfig, Metrics, PlatformAdapter, Tokens } from "./types";

export interface YouTubeConfig extends BaseConfig {
  clientId: string;
  clientSecret: string;
}

// Must be a multiple of 256 KiB for resumable uploads (last chunk may be any size).
const CHUNK = 8 * 1024 * 1024;
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos";

export function createYouTube(cfg: YouTubeConfig): PlatformAdapter {
  const http = (url: string, init: RequestInit, t?: Tokens, accept?: number[]) =>
    request(url, init, {
      platform: "youtube",
      fetch: cfg.fetch,
      sleep: cfg.sleep,
      accept,
      secrets: [t?.accessToken, t?.refreshToken, cfg.clientSecret],
    });
  const auth = (t: Tokens) => ({ authorization: `Bearer ${t.accessToken}` });

  return {
    platform: "youtube",

    async refresh(tokens) {
      if (!tokens.refreshToken) throw new PlatformError("auth", "youtube", "no refresh token");
      const res = await http(
        "https://oauth2.googleapis.com/token",
        {
          method: "POST",
          body: new URLSearchParams({
            grant_type: "refresh_token",
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            refresh_token: tokens.refreshToken,
          }),
        },
        tokens,
      );
      const j = (await res.json()) as { access_token: string; expires_in: number };
      // Google doesn't rotate the refresh token here.
      return { ...tokens, accessToken: j.access_token, expiresAt: Date.now() + j.expires_in * 1000 };
    },

    async publish({ tokens, video, meta, opts }) {
      if (!video.read || video.sizeBytes <= 0) throw new PlatformError("invalid", "youtube", "video.read and sizeBytes required");
      const init = await http(
        `${UPLOAD}?uploadType=resumable&part=snippet,status`,
        {
          method: "POST",
          headers: {
            ...auth(tokens),
            "content-type": "application/json; charset=UTF-8",
            "x-upload-content-length": String(video.sizeBytes),
            "x-upload-content-type": "video/mp4",
          },
          body: JSON.stringify({
            snippet: {
              title: meta.title.slice(0, 100),
              description: meta.description ?? "",
              tags: meta.tags,
              categoryId: opts?.categoryId ?? "20", // verify: 20 = Gaming
            },
            status: {
              privacyStatus: opts?.privacy ?? "public",
              selfDeclaredMadeForKids: false,
              containsSyntheticMedia: !!meta.isAi, // verify: field name/availability in videos.insert
            },
          }),
        },
        tokens,
      );
      const session = init.headers.get("location");
      if (!session) throw new PlatformError("unknown", "youtube", "no upload session URL");

      const size = video.sizeBytes;
      for (let start = 0; start < size; start += CHUNK) {
        const end = Math.min(start + CHUNK, size);
        const res = await http(
          session,
          {
            method: "PUT",
            headers: { "content-range": `bytes ${start}-${end - 1}/${size}`, "content-type": "video/mp4" },
            body: new Uint8Array(await video.read(start, end)), // copy onto a plain ArrayBuffer (fetch BodyInit type)
          },
          tokens,
          [308],
        );
        if (end < size) continue;
        const j = (await res.json().catch(() => ({}))) as { id?: string };
        if (!j.id) throw new PlatformError("unknown", "youtube", "upload finished without video id", res.status);
        return { platformPostId: j.id, status: "published" };
      }
      throw new PlatformError("unknown", "youtube", "upload loop ended early");
    },

    async stats(tokens, id) {
      const res = await http(
        `https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${encodeURIComponent(id)}`,
        { headers: auth(tokens) },
        tokens,
      );
      const s = ((await res.json()) as any).items?.[0]?.statistics ?? {};
      const m: Metrics = { views: +s.viewCount || 0, likes: +s.likeCount || 0, comments: +s.commentCount || 0, shares: 0 };
      // Shares and watch time live only in the Analytics API, which lags ~2 days; best effort.
      try {
        const today = new Date().toISOString().slice(0, 10);
        const q = new URLSearchParams({
          ids: "channel==MINE",
          startDate: "2020-01-01",
          endDate: today,
          metrics: "shares,averageViewDuration",
          filters: `video==${id}`,
        });
        const r = await http(`https://youtubeanalytics.googleapis.com/v2/reports?${q}`, { headers: auth(tokens) }, tokens);
        const row = ((await r.json()) as any).rows?.[0];
        if (row) {
          m.shares = +row[0] || 0;
          m.avgViewDurationS = +row[1] || 0;
        }
      } catch (e) {
        if (e instanceof PlatformError && e.kind === "auth") throw e;
      }
      return m;
    },

    async revoke(tokens) {
      await http(
        "https://oauth2.googleapis.com/revoke",
        { method: "POST", body: new URLSearchParams({ token: tokens.refreshToken ?? tokens.accessToken }) },
        tokens,
      );
    },
  };
}
