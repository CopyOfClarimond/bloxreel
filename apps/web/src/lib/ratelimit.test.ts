import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rpc: null as null | ((name: string, args: Record<string, unknown>) => Promise<{ data?: unknown; error: unknown }>), upstash: false }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => (h.rpc ? { rpc: h.rpc } : null) }));
vi.mock("@/lib/env", () => ({ features: { get upstash() { return h.upstash; } }, serverEnv: () => ({ UPSTASH_REDIS_REST_URL: "https://x", UPSTASH_REDIS_REST_TOKEN: "t" }) }));
vi.mock("@upstash/redis", () => ({ Redis: class {} }));
vi.mock("@upstash/ratelimit", () => ({ Ratelimit: class { static slidingWindow() {} async limit() { throw new Error("down"); } } }));
import { limit, limitKey } from "./ratelimit";

beforeEach(() => { h.rpc = null; h.upstash = false; });

describe("in-memory fallback (demo, per-minute rule)", () => {
  it("allows N then blocks, per key", async () => {
    for (let i = 0; i < 3; i++) expect((await limit("downloadLink", "a@x.com")).ok).toBe(true);
    const blocked = await limit("downloadLink", "a@x.com");
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterS).toBeGreaterThan(0);
    expect((await limit("downloadLink", "b@x.com")).ok).toBe(true);
  });
  it("counts weights", async () => {
    expect((await limit("uploadMb", "u", 9_900)).ok).toBe(true);
    expect((await limit("uploadMb", "u", 200)).ok).toBe(false);
  });
});

describe.each([false, true])("database fallback (Upstash configured but down: %s)", (upstash) => {
  it("counts hourly and daily rules in the database, shared by every instance", async () => {
    h.upstash = upstash;
    const rpc = vi.fn(async () => ({ data: 0 as number, error: null }));
    h.rpc = rpc;
    expect(await limit("batchStart", "u1")).toEqual({ ok: true, retryAfterS: 0 });
    expect(rpc).toHaveBeenCalledWith("rate_hit", { p_key: "batchStart:u1", p_n: 1, p_max: 100, p_window_s: 86400 });
    rpc.mockResolvedValue({ data: 77, error: null });
    expect(await limit("batchStart", "u1")).toEqual({ ok: false, retryAfterS: 77 });
  });
  it("money rules close when the database cannot answer, the others count in memory", async () => {
    h.upstash = upstash;
    h.rpc = async () => ({ error: { message: "x" } });
    expect((await limit("batchStart", "u2")).ok).toBe(false);
    expect((await limit("billing", `u2${upstash}`)).ok).toBe(true);
  });
});

it("the plan lock lets one of two parallel calls through, and closes when the database cannot answer", async () => {
  const both = await Promise.all([limit("planChange", "p1"), limit("planChange", "p1")]);
  expect(both.map((r) => r.ok)).toEqual([true, false]);
  h.rpc = async () => ({ error: { message: "x" } });
  expect(await limit("planChange", "p2")).toMatchObject({ ok: false, down: true });
});

it("a whole IPv6 /64 counts as one; IPv4 and user ids stay as they are", () => {
  expect(limitKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2");
  expect(limitKey("2001:db8:1:2:bbbb:c:d:e")).toBe("2001:db8:1:2");
  expect(limitKey("2001:db8::7")).toBe("2001:db8:0:0");
  for (const k of ["1.2.3.4", "::ffff:1.2.3.4", "unknown", "0b1c-uuid"]) expect(limitKey(k)).toBe(k);
});
