import { describe, expect, it } from "vitest";
import { createTikTok, tiktokChunks } from "../src/tiktok";
import { bytes, fakeFetch, hdr, json, sleep } from "./helpers";

const tokens = { accessToken: "AT-SECRET", refreshToken: "RT-SECRET" };
const info = { privacy_level_options: ["SELF_ONLY", "PUBLIC_TO_EVERYONE"], comment_disabled: false, duet_disabled: true, stitch_disabled: false, max_video_post_duration_sec: 60, creator_username: "u", creator_nickname: "n", creator_avatar_url: "" };
const cfg = (f: typeof fetch) => ({ clientKey: "ck", clientSecret: "CS-SECRET", fetch: f, sleep });
const ok = (data: unknown) => json({ data, error: { code: "ok" } });

describe("tiktokChunks", () => {
  it("single chunk under 10 MB (incl. <5 MB)", () => {
    expect(tiktokChunks(1)).toEqual({ chunkSize: 1, totalChunks: 1, ranges: [[0, 1]] });
    expect(tiktokChunks(4_999_999).totalChunks).toBe(1);
    expect(tiktokChunks(9_999_999)).toMatchObject({ chunkSize: 9_999_999, totalChunks: 1 });
  });
  it("exact multiple and remainder absorbed by last chunk", () => {
    expect(tiktokChunks(10_000_000).totalChunks).toBe(1);
    expect(tiktokChunks(20_000_000).ranges).toEqual([[0, 10_000_000], [10_000_000, 20_000_000]]);
    const p = tiktokChunks(25_000_000);
    expect(p.ranges).toEqual([[0, 10_000_000], [10_000_000, 25_000_000]]);
    expect(p.chunkSize).toBe(10_000_000);
  });
  it("rejects empty and oversize", () => {
    expect(() => tiktokChunks(0)).toThrow();
    expect(() => tiktokChunks(5_000_000_000)).toThrow();
  });
});

describe("tiktok", () => {
  const video = (size: number, durationS = 30) => ({ sizeBytes: size, durationS, read: async (s: number, e: number) => bytes(e - s) });

  it("init, chunk PUTs with Content-Range, status fetch", async () => {
    const size = 25_000_000;
    const { fetch, calls } = fakeFetch((url) => {
      if (url.includes("creator_info")) return ok(info);
      if (url.includes("video/init")) return ok({ publish_id: "P1", upload_url: "https://up.test/u?sig=SECRET" });
      if (url.includes("status/fetch")) return ok({ status: "PUBLISH_COMPLETE", publicaly_available_post_id: [777] });
      return new Response(null, { status: 206 });
    });
    const tt = createTikTok(cfg(fetch));
    const r = await tt.publish({ tokens, video: video(size), meta: { title: "hi", tags: ["fun"], isAi: true }, opts: { privacy: "SELF_ONLY" } });
    expect(r).toEqual({ platformPostId: "P1", status: "processing" });

    const init = JSON.parse(calls[1].init.body as string);
    expect(init.post_info).toMatchObject({ privacy_level: "SELF_ONLY", is_aigc: true, disable_duet: true, disable_comment: false, title: "hi #fun" });
    expect(init.source_info).toEqual({ source: "FILE_UPLOAD", video_size: size, chunk_size: 10_000_000, total_chunk_count: 2 });
    expect(hdr(calls[2], "content-range")).toBe("bytes 0-9999999/25000000");
    expect(hdr(calls[3], "content-range")).toBe("bytes 10000000-24999999/25000000");

    expect(await tt.checkStatus!(tokens, "P1")).toEqual({ status: "published", platformPostId: "777" });
    expect(JSON.parse(calls[4].init.body as string)).toEqual({ publish_id: "P1" });
  });

  it("refuses without privacy_level before any request", async () => {
    const { fetch, calls } = fakeFetch(() => ok(info));
    const p = createTikTok(cfg(fetch)).publish({ tokens, video: video(1000), meta: { title: "t" } });
    await expect(p).rejects.toMatchObject({ kind: "invalid" });
    expect(calls).toHaveLength(0);
  });

  it("refuses when duration exceeds creator max or privacy not offered", async () => {
    const { fetch, calls } = fakeFetch(() => ok(info));
    const tt = createTikTok(cfg(fetch));
    await expect(tt.publish({ tokens, video: video(1000, 61), meta: { title: "t" }, opts: { privacy: "SELF_ONLY" } })).rejects.toMatchObject({ kind: "invalid" });
    await expect(tt.publish({ tokens, video: video(1000), meta: { title: "t" }, opts: { privacy: "FOLLOWER_OF_CREATOR" } })).rejects.toMatchObject({ kind: "invalid" });
    expect(calls.every((c) => c.url.includes("creator_info"))).toBe(true);
  });

  it("inbox upload uses the inbox endpoint", async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.includes("inbox") ? ok({ publish_id: "P2", upload_url: "https://up.test/u" }) : new Response(null, { status: 201 }));
    const r = await createTikTok(cfg(fetch)).inboxUpload({ tokens, video: video(1000) });
    expect(r.platformPostId).toBe("P2");
    expect(calls[0].url).toContain("/v2/post/publish/inbox/video/init/");
  });

  it("200 with error body becomes PlatformError, tokens redacted", async () => {
    const { fetch } = fakeFetch(() => json({ error: { code: "access_token_invalid", message: "AT-SECRET bad" } }));
    const e = await createTikTok(cfg(fetch)).creatorInfo(tokens).catch((x) => x);
    expect(e.kind).toBe("auth");
    expect(e.message).not.toContain("AT-SECRET");
  });

  it("refresh stores rotated refresh token", async () => {
    const { fetch } = fakeFetch(() => json({ access_token: "N", refresh_token: "NR", expires_in: 86400 }));
    const t = await createTikTok(cfg(fetch)).refresh(tokens);
    expect(t).toMatchObject({ accessToken: "N", refreshToken: "NR" });
  });
});
