import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createZernio, platformOptions, verifyZernioSignature } from "../src/zernio";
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
    expect(b.platforms[0].platformOptions).toMatchObject({
      privacy_level: "SELF_ONLY", allow_comment: true, allow_duet: false, allow_stitch: true, video_made_with_ai: true, commercialContentType: "brand_content",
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
  });

  it("checkStatus reads the platform leg", async () => {
    const leg = (status: string, error?: unknown) => json({ id: "ZP1", status: "partial", platforms: [{ platform: "youtube", status: "published" }, { platform: "tiktok", status, error }] });
    const st = (res: Response) => z(fakeFetch(() => res).fetch).adapter("tiktok").checkStatus("ZP1");
    expect(await st(leg("published"))).toEqual({ status: "published" });
    expect(await st(leg("uploading"))).toEqual({ status: "processing" });
    expect(await st(leg("failed", { message: "too long" }))).toEqual({ status: "failed", reason: "too long" });
  });

  it("stats maps metrics, nulls become 0, pending throws transient", async () => {
    const ok = fakeFetch(() => json({ data: [{ syncStatus: "synced", metrics: { views: 10, likes: 2, comments: null, shares: null, saves: 1, watchSeconds: 4.5 } }] }));
    expect(await z(ok.fetch).adapter("youtube").stats("ZP1")).toEqual({ views: 10, likes: 2, comments: 0, shares: 0, saves: 1, avgViewDurationS: 4.5 });
    expect(ok.calls[0].url).toContain("/metrics/posts?postId=ZP1");
    const pending = fakeFetch(() => json({ data: [{ syncStatus: "pending", metrics: {} }] }));
    await expect(z(pending.fetch).adapter("youtube").stats("ZP1")).rejects.toMatchObject({ kind: "transient" });
  });

  it("errors: reconnect_required is auth, key never leaks", async () => {
    const { fetch } = fakeFetch(() => json({ error: { code: "reconnect_required", message: "bad sk_SECRET" } }, 409));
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
  });

  it("webhook signature", () => {
    const body = '{"event":"account.disconnected"}';
    const sig = createHmac("sha256", "s").update(body).digest("hex");
    expect(verifyZernioSignature(body, sig, "s")).toBe(true);
    expect(verifyZernioSignature(body + " ", sig, "s")).toBe(false);
    expect(verifyZernioSignature(body, null, "s")).toBe(false);
  });
});
