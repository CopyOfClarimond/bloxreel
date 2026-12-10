import { describe, expect, it } from "vitest";
import { createInstagram } from "../src/instagram";
import { fakeFetch, json, sleep } from "./helpers";

const tokens = { accessToken: "AT-SECRET", accountId: "IG1" };
const video = { sizeBytes: 1, durationS: 10, url: "https://r2.test/v.mp4?sig=X" };

describe("instagram", () => {
  it("container, poll until FINISHED, publish", async () => {
    let polls = 0;
    const { fetch, calls } = fakeFetch((url) => {
      if (url.endsWith("/IG1/media")) return json({ id: "C1" });
      if (url.includes("/C1?fields")) return json({ status_code: ++polls < 2 ? "IN_PROGRESS" : "FINISHED" });
      if (url.endsWith("/media_publish")) return json({ id: "M1" });
      return json({}, 404);
    });
    const r = await createInstagram({ fetch, sleep }).publish({ tokens, video, meta: { title: "t", tags: ["a"] } });
    expect(r).toEqual({ platformPostId: "M1", status: "published" });
    expect(polls).toBe(2);
    const body = (calls[0].init.body as URLSearchParams);
    expect(body.get("media_type")).toBe("REELS");
    expect(body.get("video_url")).toBe(video.url);
    expect(body.get("caption")).toBe("t #a");
    expect(calls[calls.length - 1].init.body).toSatisfy((b: URLSearchParams) => b.get("creation_id") === "C1");
  });

  it("ERROR status becomes PlatformError and never publishes", async () => {
    const { fetch, calls } = fakeFetch((url) =>
      url.endsWith("/media") ? json({ id: "C1" }) : json({ status_code: "ERROR", status: "bad AT-SECRET" }));
    const e = await createInstagram({ fetch, sleep }).publish({ tokens, video, meta: { title: "t" } }).catch((x) => x);
    expect(e).toMatchObject({ name: "PlatformError", kind: "invalid" });
    expect(calls.some((c) => c.url.endsWith("media_publish"))).toBe(false);
  });

  it("401 auth error leaks no token", async () => {
    const { fetch, calls } = fakeFetch(() => json({ error: { message: "Invalid token AT-SECRET", code: 190 } }, 401));
    const e = await createInstagram({ fetch, sleep }).publishingLimit(tokens).catch((x) => x);
    expect(e.kind).toBe("auth");
    expect(e.message).not.toContain("AT-SECRET");
    expect(calls).toHaveLength(1);
  });

  it("publishingLimit and refresh", async () => {
    const { fetch } = fakeFetch((url) =>
      url.includes("refresh_access_token") ? json({ access_token: "NEW", expires_in: 5184000 })
        : json({ data: [{ quota_usage: 3, config: { quota_total: 25 } }] }));
    const ig = createInstagram({ fetch, sleep });
    expect(await ig.publishingLimit(tokens)).toEqual({ used: 3, total: 25 });
    expect((await ig.refresh(tokens)).accessToken).toBe("NEW");
  });
});
