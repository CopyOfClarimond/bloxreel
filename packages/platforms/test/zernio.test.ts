import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createZernio, mergeMetrics, platformOptions, verifyZernioSignature } from "../src/zernio";
import { fakeFetch, hdr, json, sleep } from "./helpers";

const z = (f: typeof fetch) => createZernio({ apiKey: "sk_SECRET", fetch: f, sleep });
const input = { accountId: "A1", videoUrl: "https://r2.test/v.mp4?sig=X", meta: { title: "T", description: "D", tags: ["a"], isAi: true }, idempotencyKey: "post-1" };

describe("zernio", () => {
  it("publish: sends bearer + idempotency key, maps TikTok options, returns the post id", async () => {
    const { fetch, calls } = fakeFetch(() => json({ id: "ZP1" }, 202));
    const r = await z(fetch).adapter("tiktok").publish({ ...input, opts: { privacy: "SELF_ONLY", disableDuet: true, brandContent: true } });
    expect(r).toEqual({ platformPostId: "ZP1", status: "processing" });
    expect(calls[0].url).toBe("https://api.zernio.com/v2/posts");
    expect(hdr(calls[0], "authorization")).toBe("Bearer sk_SECRET");
    expect(hdr(calls[0], "idempotency-key")).toBe("post-1");
    const b = JSON.parse(String(calls[0].init.body));
    expect(b).toMatchObject({ content: "D #a", publishNow: true, mediaItems: [{ type: "video", url: input.videoUrl }] });
    expect(b.platforms[0]).toMatchObject({ platform: "tiktok", accountId: "A1" });
    expect(b.externalId).toBe("post-1");
    // toEqual: v2 answers 400 to any extra name.
    expect(b.platforms[0].platformOptions).toEqual({
      privacyLevel: "SELF_ONLY", allowComment: true, allowDuet: false, allowStitch: true, contentPreviewConfirmed: true, expressConsentGiven: true,
      videoMadeWithAi: true, commercialContentType: "brand_content",
    });
  });

  describe("publish retry", () => {
    const run = (status: number, code: string, found: unknown[]) => {
      const f = fakeFetch((_u, init) => (init.method === "POST" ? json({ error: { code, message: "no" } }, status) : json({ data: found })));
      return { calls: f.calls, res: z(f.fetch).adapter("instagram").publish(input) };
    };
    it("reused key (re-signed URL) or duplicate content returns the first post", async () => {
      for (const [status, code] of [[422, "idempotency_key_reused"], [409, "duplicate_content"]] as const) {
        const { calls, res } = run(status, code, [{ id: "ZP1" }]);
        expect(await res).toEqual({ platformPostId: "ZP1", status: "processing" });
        expect(calls.map((c) => c.init.method)).toEqual(["POST", "GET"]);
        expect(calls[1].url).toBe("https://api.zernio.com/v2/posts?externalId=post-1");
      }
    });
    it("not found: a reused key waits, a real duplicate fails", async () => {
      await expect(run(422, "idempotency_key_reused", []).res).rejects.toMatchObject({ kind: "transient" });
      await expect(run(409, "duplicate_content", []).res).rejects.toMatchObject({ kind: "invalid" });
    });
    it("first request still running is transient; other refusals are not looked up", async () => {
      await expect(run(409, "idempotency_conflict", []).res).rejects.toMatchObject({ kind: "transient" });
      const bad = run(422, "account_restricted", []);
      await expect(bad.res).rejects.toMatchObject({ kind: "invalid" });
      expect(bad.calls).toHaveLength(1);
    });
  });

  it("TikTok without a privacy level fails before any request", async () => {
    const { fetch, calls } = fakeFetch(() => json({ id: "x" }));
    await expect(z(fetch).adapter("tiktok").publish(input)).rejects.toMatchObject({ kind: "invalid" });
    expect(calls).toHaveLength(0);
  });

  it("YouTube and Instagram options", () => {
    expect(platformOptions("youtube", { meta: { title: "x".repeat(150), isAi: true } })).toMatchObject({ visibility: "public", containsSyntheticMedia: true, categoryId: "20" });
    expect(platformOptions("youtube", { meta: { title: "t" }, opts: { privacy: "unlisted" } })).toMatchObject({ visibility: "unlisted" });
    expect(platformOptions("instagram", { meta: { title: "t" } })).toBeUndefined();
    expect(platformOptions("instagram", { meta: { title: "t", isAi: true } })).toEqual({ isAiGenerated: true });
  });

  it("createConnection sends an idempotency key", async () => {
    const { fetch, calls } = fakeFetch(() => json({ id: "C1", authUrl: "https://x.test/auth" }, 201));
    await z(fetch).createConnection({ platform: "tiktok", profileId: "P1", redirectUrl: "https://x.test/back" });
    expect(calls[0].url).toBe("https://api.zernio.com/v2/connections");
    expect(hdr(calls[0], "idempotency-key")).toBeTruthy();
  });

  it("checkStatus reads the platform leg", async () => {
    const leg = (status: string, error?: unknown) => json({ id: "ZP1", status: "partial", platforms: [{ platform: "youtube", status: "published" }, { platform: "tiktok", status, error }] });
    const st = (res: Response) => z(fakeFetch(() => res).fetch).adapter("tiktok").checkStatus("ZP1");
    expect(await st(leg("published"))).toEqual({ status: "published" });
    expect(await st(leg("uploading"))).toEqual({ status: "processing" });
    expect(await st(leg("failed", { message: "too long" }))).toEqual({ status: "failed", reason: "too long" });
  });

  describe("stats", () => {
    const DAY = 86_400_000;
    const row = (metrics: object, extra: object = {}) => ({ syncStatus: "synced", platformPostId: "yt1", publishedAt: "2026-12-10T02:00:00Z", metrics, ...extra });
    const plain = { views: 10, likes: 2, comments: null, shares: null };

    it("one argument: basic numbers, missing stays missing, no data throws transient", async () => {
      const ok = fakeFetch(() => json({ data: [row({ ...plain, saves: null, reach: null })] }));
      const m = await z(ok.fetch).adapter("youtube").stats("ZP1");
      expect(JSON.parse(JSON.stringify(m))).toEqual({ views: 10, likes: 2, comments: 0 });
      expect(ok.calls.map((c) => c.url)).toEqual(["https://api.zernio.com/v2/metrics/posts?postId=ZP1&include=post"]);
      for (const syncStatus of ["pending", "unavailable"]) {
        const f = fakeFetch(() => json({ data: [{ syncStatus, metrics: {} }] }));
        await expect(z(f.fetch).adapter("youtube").stats("ZP1")).rejects.toMatchObject({ kind: "transient" });
      }
    });

    it("Instagram: watch time in ms, skip rate, percent viewed from the video length", async () => {
      const f = fakeFetch(() => json({ data: [row({ ...plain, shares: 1, saves: 3, reach: 8, averageWatchTime: 4500, skipRate: 41.5 })] }));
      expect(await z(f.fetch).adapter("instagram").stats("ZP1", { accountId: "A1", durationS: 18, ageMs: 4 * DAY })).toEqual({
        views: 10, likes: 2, comments: 0, shares: 1, saves: 3, reach: 8, avgViewDurationS: 4.5, avgViewPct: 25, skipPct: 41.5,
      });
      expect(f.calls).toHaveLength(1);
    });

    it("TikTok: curve and sources in percent, whichever unit arrives", async () => {
      for (const k of [1, 100]) {
        const f = fakeFetch(() => json({ data: [row({ ...plain, follows: 2, completionRate: 0.3, averageWatchTime: 6000 }, {
          post: { videoDurationSeconds: 12 },
          breakdowns: { retentionCurve: { "0": k, "10": 0.4 * k, "3": 0.62 * k }, impressionSources: { forYou: 0.9 * k, search: 0.1 * k } },
        })] }));
        expect(await z(f.fetch).adapter("tiktok").stats("ZP1")).toEqual({
          views: 10, likes: 2, comments: 0, followsGained: 2, completionPct: 30, avgViewDurationS: 6, avgViewPct: 50,
          retention: [{ s: 0, pct: 100 }, { s: 3, pct: 62 }, { s: 10, pct: 40 }], trafficSources: { forYou: 90, search: 10 },
        });
        expect(f.calls[0].url).toContain("include=post,retentionCurve,impressionSources");
      }
    });

    it("TikTok: zeros before the deep stats are ready are missing, and a refused include keeps the basics", async () => {
      const f = fakeFetch((url) => (url.includes("retentionCurve")
        ? json({ error: { code: "missing_scope" } }, 403)
        : json({ data: [row({ ...plain, saves: 0, follows: 0, reach: 0, completionRate: 0, averageWatchTime: 0 }, { breakdowns: { retentionCurve: {} } })] })));
      expect(await z(f.fetch).adapter("tiktok").stats("ZP1")).toEqual({ views: 10, likes: 2, comments: 0 });
      expect(f.calls).toHaveLength(2);
    });

    const point = (dimension: string, audienceWatchRatio: number) => ({ breakdown: "elapsedVideoTimeRatio", dimension, metrics: { audienceWatchRatio } });
    const day = (views: number, averageViewDuration: number, averageViewPercentage: number) => ({ date: "d", metrics: { views, averageViewDuration, averageViewPercentage, shares: 1, subscribersGained: 2 } });
    const yt = (curve: () => Response) => fakeFetch((url) => {
      if (url.includes("groupBy=retention")) return curve();
      if (url.includes("/metrics/insights")) return json({ data: [day(90, 10, 50), day(10, 20, 100)] });
      return json({ data: [row(plain)] });
    });
    const ctx = { accountId: "A1", durationS: 20, ageMs: 4 * DAY };

    it("YouTube: curve in seconds, daily rows added up and weighted by views", async () => {
      const f = yt(() => json({ data: [point("0.5", 0.6), point("0.01", 1.2)], meta: { video: { durationSeconds: 99 } } }));
      expect(await z(f.fetch).adapter("youtube").stats("ZP1", ctx)).toEqual({
        views: 10, likes: 2, comments: 0, shares: 2, followsGained: 4, avgViewDurationS: 11, avgViewPct: 55,
        retention: [{ s: 0.2, pct: 120 }, { s: 10, pct: 60 }],
      });
      expect(f.calls[1].url).toBe("https://api.zernio.com/v2/metrics/insights?accountId=A1&platformPostId=yt1&groupBy=retention");
      expect(f.calls[2].url).toContain("granularity=day&fromDate=2026-12-09");
    });

    it("YouTube: a failed insights call keeps everything else; no calls outside day 3 to 10", async () => {
      const f = yt(() => json({ error: { code: "youtube_analytics_scope_missing" } }, 412));
      const m = await z(f.fetch).adapter("youtube").stats("ZP1", ctx);
      expect(m).toMatchObject({ views: 10, avgViewDurationS: 11 });
      expect(m.retention).toBeUndefined();
      for (const ageMs of [2.9 * DAY, 10.1 * DAY]) {
        const g = yt(() => json({}));
        await z(g.fetch).adapter("youtube").stats("ZP1", { ...ctx, ageMs });
        expect(g.calls).toHaveLength(1);
      }
    });

    it("mergeMetrics: empty never overwrites, 0 and new values do", () => {
      const old = { views: 10, likes: 5, comments: 1, reach: 9, retention: [{ s: 0, pct: 100 }], trafficSources: { forYou: 100 } };
      expect(mergeMetrics(old, { views: 20, likes: 0, comments: 1, reach: undefined, retention: [], trafficSources: {} })).toEqual({ ...old, views: 20, likes: 0 });
      expect(mergeMetrics(null, { views: 1, likes: 0, comments: 0 })).toEqual({ views: 1, likes: 0, comments: 0 });
    });
  });

  it("errors: reconnect_required is auth, key never leaks", async () => {
    const { fetch } = fakeFetch(() => json({ error: { code: "reconnect_required", message: "bad sk_SECRET" } }, 409));
    for (const code of ["account_reconnect_required", "account_disconnected"]) {
      await expect(z(fakeFetch(() => json({ error: { code } }, 409)).fetch).adapter("tiktok").checkStatus("p")).rejects.toMatchObject({ kind: "auth" });
    }
    const e = await z(fetch).adapter("tiktok").checkStatus("p").catch((x) => x);
    expect(e).toMatchObject({ name: "PlatformError", kind: "auth" });
    expect(e.message).not.toContain("sk_SECRET");
  });

  it("profile, connection, accounts, delete (404 is fine)", async () => {
    const { fetch, calls } = fakeFetch((url, init) => {
      if (init.method === "DELETE") return json({ error: { code: "account_not_found" } }, 404);
      if (url.endsWith("/profiles")) return json({ id: "PR1" }, 201);
      if (url.endsWith("/connections")) return json({ id: "C1", authUrl: "https://auth.test/x" }, 201);
      return json({ data: [{ id: "A1", platform: "tiktok", platformUserId: "u", username: "me", status: "connected" }] });
    });
    const c = z(fetch);
    expect(await c.createProfile("u1")).toEqual({ id: "PR1" });
    expect(hdr(calls[0], "idempotency-key")).toBe("profile-u1");
    expect(await c.createConnection({ platform: "tiktok", profileId: "PR1", redirectUrl: "https://s.test/cb" })).toEqual({ id: "C1", authUrl: "https://auth.test/x" });
    expect((await c.listAccounts("PR1", "tiktok"))[0]).toMatchObject({ id: "A1", username: "me" });
    expect(calls[2].url).toContain("profileId=PR1");
    await expect(c.deleteAccount("A1")).resolves.toBeUndefined();
    expect(calls[3].url).toContain("purge=true");
    await expect(c.deleteProfile("PR1")).resolves.toBeUndefined();
    expect(calls[4]).toMatchObject({ url: expect.stringMatching(/\/profiles\/PR1$/) });
    expect(calls[4].init.method).toBe("DELETE");
    expect(hdr(calls[3], "idempotency-key")).toBeTruthy();
    expect(hdr(calls[4], "idempotency-key")).toBeTruthy();
    await c.deleteAccount("A1"); // a later delete must not replay the first one
    expect(hdr(calls[5], "idempotency-key")).not.toBe(hdr(calls[3], "idempotency-key"));
  });

  it("createProfile finds the existing profile on an externalId conflict", async () => {
    const { fetch, calls } = fakeFetch((_u, init) => (init.method === "POST" ? json({ error: { code: "profile_external_id_conflict" } }, 409) : json({ data: [{ id: "PR1" }] })));
    expect(await z(fetch).createProfile("u1")).toEqual({ id: "PR1" });
    expect(calls[1].url).toMatch(/\/profiles\?externalId=u1$/);
  });

  it("an account that needs reconnection is not connected", async () => {
    const { fetch } = fakeFetch(() => json({ data: [{ id: "A1", platform: "tiktok", platformUserId: "u", username: "me", status: "connected", needsReconnection: true }] }));
    expect((await z(fetch).listAccounts("PR1"))[0].status).toBe("disconnected");
  });

  it("webhook signature (Standard Webhooks)", () => {
    const now = 1_797_000_000_000;
    const key = Buffer.from("k".repeat(32));
    const secret = `whsec_${key.toString("base64")}`;
    const body = '{"type":"account.disconnected"}';
    const headers = (ts = now / 1000, k = key) =>
      new Headers({ "webhook-id": "e1", "webhook-timestamp": String(ts), "webhook-signature": `v1,${createHmac("sha256", k).update(`e1.${ts}.${body}`).digest("base64")}` });
    expect(verifyZernioSignature(body, headers(), secret, now)).toBe(true);
    const two = headers(); two.set("webhook-signature", `v1,old ${two.get("webhook-signature")}`);
    expect(verifyZernioSignature(body, two, secret, now)).toBe(true);
    expect(verifyZernioSignature(body + " ", headers(), secret, now)).toBe(false);
    expect(verifyZernioSignature(body, headers(now / 1000 - 301), secret, now)).toBe(false); // replay
    const moved = headers(now / 1000 - 301); moved.set("webhook-timestamp", String(now / 1000));
    expect(verifyZernioSignature(body, moved, secret, now)).toBe(false);
    expect(verifyZernioSignature(body, new Headers(), secret, now)).toBe(false);
    expect(verifyZernioSignature(body, headers(now / 1000, Buffer.alloc(0)), "whsec_", now)).toBe(false); // an empty key must never verify
  });
});

describe("zernio: asking and taking back", () => {
  it("find reads the post by the key it was sent with; none is null", async () => {
    const f = fakeFetch(() => json({ data: [{ id: "ZP1", status: "published" }] }));
    expect(await z(f.fetch).adapter("tiktok").find("post-1")).toEqual({ platformPostId: "ZP1", status: "published" });
    expect(f.calls[0].url).toBe("https://api.zernio.com/v2/posts?externalId=post-1");
    expect(await z(fakeFetch(() => json({ data: [] })).fetch).adapter("tiktok").find("post-1")).toBeNull();
  });
  it("cancel deletes the post; gone already is fine, a refusal is not", async () => {
    const f = fakeFetch(() => json({}));
    await z(f.fetch).adapter("tiktok").cancel("ZP1");
    expect([f.calls[0].init.method, f.calls[0].url]).toEqual(["DELETE", "https://api.zernio.com/v2/posts/ZP1"]);
    await z(fakeFetch(() => json({}, 404)).fetch).adapter("tiktok").cancel("ZP1");
    await expect(z(fakeFetch(() => json({}, 409)).fetch).adapter("tiktok").cancel("ZP1")).rejects.toThrow();
  });
});
