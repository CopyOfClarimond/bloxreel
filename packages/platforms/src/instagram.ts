import { caption } from "./caption";
import { PlatformError, request } from "./http";
import type { BaseConfig, Metrics, PlatformAdapter, Tokens } from "./types";

export interface InstagramConfig extends BaseConfig {
  /** verify: current Graph API version for graph.instagram.com */
  apiVersion?: string;
  pollIntervalMs?: number;
  maxPolls?: number;
}

export interface InstagramAdapter extends PlatformAdapter {
  publishingLimit(tokens: Tokens): Promise<{ used: number; total: number }>;
}

export function createInstagram(cfg: InstagramConfig = {}): InstagramAdapter {
  const base = `https://graph.instagram.com/${cfg.apiVersion ?? "v23.0"}`;
  const http = (url: string, init: RequestInit, t: Tokens) =>
    request(url, init, { platform: "instagram", fetch: cfg.fetch, sleep: cfg.sleep, secrets: [t.accessToken] });
  // verify: Bearer header accepted on graph.instagram.com (keeps the token out of URLs)
  const auth = (t: Tokens) => ({ authorization: `Bearer ${t.accessToken}` });
  const igId = (t: Tokens) => {
    if (!t.accountId) throw new PlatformError("invalid", "instagram", "accountId (ig user id) required");
    return t.accountId;
  };
  const sleep = cfg.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  return {
    platform: "instagram",

    async refresh(tokens) {
      // Long-lived tokens refresh with themselves (must be >24 h old and unexpired); token goes in the query by design of this endpoint.
      const res = await http(
        `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(tokens.accessToken)}`,
        {},
        tokens,
      );
      const j = (await res.json()) as { access_token: string; expires_in: number };
      return { ...tokens, accessToken: j.access_token, expiresAt: Date.now() + j.expires_in * 1000 };
    },

    async publish({ tokens, video, meta }) {
      if (!video.url) throw new PlatformError("invalid", "instagram", "video.url required");
      const id = igId(tokens);
      const form = (o: Record<string, string>) => ({ method: "POST", headers: auth(tokens), body: new URLSearchParams(o) });

      const created = await http(
        `${base}/${id}/media`,
        form({ media_type: "REELS", video_url: video.url, caption: caption(meta, 2200), share_to_feed: "true" }),
        tokens,
      );
      const containerId = ((await created.json()) as { id: string }).id;

      const maxPolls = cfg.maxPolls ?? 60;
      let finished = false;
      for (let i = 0; i < maxPolls && !finished; i++) {
        const r = await http(`${base}/${containerId}?fields=status_code,status`, { headers: auth(tokens) }, tokens);
        const s = (await r.json()) as { status_code: string; status?: string };
        if (s.status_code === "FINISHED") finished = true;
        else if (s.status_code === "ERROR" || s.status_code === "EXPIRED") {
          throw new PlatformError("invalid", "instagram", `container ${s.status_code}: ${s.status ?? ""}`, undefined, s.status_code);
        } else await sleep(cfg.pollIntervalMs ?? 5000);
      }
      if (!finished) throw new PlatformError("transient", "instagram", "container still processing, try later");

      const pub = await http(`${base}/${id}/media_publish`, form({ creation_id: containerId }), tokens);
      return { platformPostId: ((await pub.json()) as { id: string }).id, status: "published" };
    },

    async publishingLimit(tokens) {
      const r = await http(`${base}/${igId(tokens)}/content_publishing_limit?fields=quota_usage,config`, { headers: auth(tokens) }, tokens);
      const d = ((await r.json()) as any).data?.[0] ?? {};
      return { used: d.quota_usage ?? 0, total: d.config?.quota_total ?? 0 }; // verify: 25 per 24 h
    },

    async stats(tokens, mediaId) {
      // verify: metric names for Reels (views, saved, ig_reels_avg_watch_time in ms)
      const r = await http(
        `${base}/${mediaId}/insights?metric=views,likes,comments,shares,saved,ig_reels_avg_watch_time`,
        { headers: auth(tokens) },
        tokens,
      );
      const v: Record<string, number> = {};
      for (const d of ((await r.json()) as any).data ?? []) v[d.name] = d.values?.[0]?.value ?? d.total_value?.value ?? 0;
      const m: Metrics = { views: v.views ?? 0, likes: v.likes ?? 0, comments: v.comments ?? 0, shares: v.shares ?? 0, saves: v.saved ?? 0 };
      if (v.ig_reels_avg_watch_time != null) m.avgViewDurationS = v.ig_reels_avg_watch_time / 1000;
      return m;
    },

    // verify: no token revoke endpoint on graph.instagram.com; user removes the app in Instagram settings. We just drop the token.
    async revoke() {},
  };
}
