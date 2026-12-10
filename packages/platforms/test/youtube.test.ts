import { describe, expect, it } from "vitest";
import { createYouTube } from "../src/youtube";
import { bytes, fakeFetch, hdr, json, sleep } from "./helpers";

const tokens = { accessToken: "AT-SECRET", refreshToken: "RT-SECRET" };
const cfg = (f: typeof fetch) => ({ clientId: "id", clientSecret: "CS-SECRET", fetch: f, sleep });

describe("youtube", () => {
  it("resumable flow, sets containsSyntheticMedia for AI", async () => {
    const size = 8 * 1024 * 1024 + 10; // two chunks
    const { fetch, calls } = fakeFetch((url, _i, n) => {
      if (n === 0) return new Response(null, { status: 200, headers: { location: "https://up.test/s?upload_id=1" } });
      if (n === 1) return new Response(null, { status: 308 });
      return json({ id: "VID1" });
    });
    const reads: [number, number][] = [];
    const yt = createYouTube(cfg(fetch));
    const r = await yt.publish({
      tokens,
      video: { sizeBytes: size, durationS: 30, read: async (s, e) => (reads.push([s, e]), bytes(e - s)) },
      meta: { title: "t", isAi: true },
    });
    expect(r).toEqual({ platformPostId: "VID1", status: "published" });
    const body = JSON.parse(calls[0].init.body as string);
    expect(body.status.containsSyntheticMedia).toBe(true);
    expect(body.status.selfDeclaredMadeForKids).toBe(false);
    expect(hdr(calls[0], "x-upload-content-length")).toBe(String(size));
    expect(hdr(calls[1], "content-range")).toBe(`bytes 0-${8 * 1024 * 1024 - 1}/${size}`);
    expect(hdr(calls[2], "content-range")).toBe(`bytes ${8 * 1024 * 1024}-${size - 1}/${size}`);
    expect(reads).toHaveLength(2);
  });

  it("containsSyntheticMedia false when not AI", async () => {
    const { fetch, calls } = fakeFetch((_u, _i, n) =>
      n === 0 ? new Response(null, { headers: { location: "https://up.test/s" } }) : json({ id: "V" }));
    await createYouTube(cfg(fetch)).publish({ tokens, video: { sizeBytes: 5, durationS: 1, read: async () => bytes(5) }, meta: { title: "t" } });
    expect(JSON.parse(calls[0].init.body as string).status.containsSyntheticMedia).toBe(false);
  });

  it("refresh keeps refresh token", async () => {
    const { fetch } = fakeFetch(() => json({ access_token: "NEW", expires_in: 3600 }));
    const t = await createYouTube(cfg(fetch)).refresh(tokens);
    expect(t.accessToken).toBe("NEW");
    expect(t.refreshToken).toBe("RT-SECRET");
  });

  it("tokens never appear in errors", async () => {
    const { fetch } = fakeFetch(() => json({ error: { message: "bad AT-SECRET RT-SECRET CS-SECRET" } }, 400));
    const e = await createYouTube(cfg(fetch)).refresh(tokens).catch((x) => x);
    for (const s of ["AT-SECRET", "RT-SECRET", "CS-SECRET"]) expect(e.message).not.toContain(s);
  });
});
