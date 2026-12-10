import { describe, expect, it } from "vitest";
import { limit } from "./ratelimit";

describe("in-memory fallback", () => {
  it("allows N then blocks, per key", async () => {
    for (let i = 0; i < 3; i++) expect((await limit("downloadLink", "a@x.com")).ok).toBe(true);
    const blocked = await limit("downloadLink", "a@x.com");
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterS).toBeGreaterThan(0);
    expect((await limit("downloadLink", "b@x.com")).ok).toBe(true);
  });
});
