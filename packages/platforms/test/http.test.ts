import { describe, expect, it } from "vitest";
import { PlatformError, request } from "../src/http";
import { fakeFetch, json, sleep } from "./helpers";

const opts = (f: typeof fetch, extra = {}) => ({ platform: "youtube" as const, fetch: f, sleep, ...extra });

describe("request", () => {
  it("401 is auth and not retried", async () => {
    const { fetch, calls } = fakeFetch(() => json({ error: { code: 401, message: "bad" } }, 401));
    await expect(request("https://x.test/a", {}, opts(fetch))).rejects.toMatchObject({ kind: "auth" });
    expect(calls).toHaveLength(1);
  });

  it("401 for our own Zernio key is transient, not the user's login", async () => {
    for (const code of ["invalid_credentials", "missing_credentials"]) {
      const { fetch } = fakeFetch(() => json({ error: { code, message: "bad key" } }, 401));
      await expect(request("https://x.test/a", {}, opts(fetch))).rejects.toMatchObject({ kind: "transient" });
    }
  });

  it("503 then 200 retries once", async () => {
    const { fetch, calls } = fakeFetch((_u, _i, n) => (n === 0 ? json({}, 503) : json({ ok: 1 })));
    const res = await request("https://x.test/a", {}, opts(fetch));
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  it("400 is invalid and not retried", async () => {
    const { fetch, calls } = fakeFetch(() => json({ error: { message: "nope" } }, 400));
    await expect(request("https://x.test/a", {}, opts(fetch))).rejects.toMatchObject({ kind: "invalid" });
    expect(calls).toHaveLength(1);
  });

  it("429 retries with Retry-After, then gives rate_limit", async () => {
    const waits: number[] = [];
    const { fetch, calls } = fakeFetch(() => json({}, 429, { "retry-after": "2" }));
    await expect(
      request("https://x.test/a", {}, { ...opts(fetch, { retries: 2 }), sleep: async (ms: number) => void waits.push(ms) }),
    ).rejects.toMatchObject({ kind: "rate_limit" });
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([2000, 2000]);
  });

  it("network errors retry then become transient", async () => {
    const f = (async () => { throw new Error("boom"); }) as unknown as typeof fetch;
    await expect(request("https://x.test/a", {}, opts(f, { retries: 1 }))).rejects.toMatchObject({ kind: "transient" });
  });

  it("classifies quota and invalid_grant", async () => {
    const q = fakeFetch(() => json({ error: { code: 403, errors: [{ reason: "quotaExceeded" }] } }, 403));
    await expect(request("https://x.test/a", {}, opts(q.fetch))).rejects.toMatchObject({ kind: "quota" });
    const g = fakeFetch(() => json({ error: "invalid_grant" }, 400));
    await expect(request("https://x.test/a", {}, opts(g.fetch))).rejects.toMatchObject({ kind: "auth" });
  });

  it("redacts tokens and query strings from errors", async () => {
    const { fetch } = fakeFetch(() => json({ error: { message: "bad TOKEN123 at https://x.test/up?upload_id=SIGNED" } }, 400));
    const e = await request("https://x.test/a?access_token=TOKEN123", {}, opts(fetch, { secrets: ["TOKEN123"] })).catch((x) => x);
    expect(e).toBeInstanceOf(PlatformError);
    expect(e.message).not.toContain("TOKEN123");
    expect(e.message).not.toContain("SIGNED");
  });
});
