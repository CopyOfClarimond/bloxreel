import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/admin", () => ({}));
vi.mock("@/lib/server/slots", () => ({ freeSlots: vi.fn(async () => [Date.parse("2030-01-01T18:00:00Z")]) }));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
import type { ZernioClient } from "@bloxreel/platforms";
import { disconnectAccounts, ensureProfile, placeAccounts, platformFromUrl, syncAccounts } from "./oauth";

// Chainable Supabase fake: records "table.method(args)" and answers every await with `data`.
function fakeDb(data: unknown = null) {
  const log: string[] = [];
  const chain = (table: string): unknown =>
    new Proxy(() => {}, {
      get(_t, m: string) {
        if (m === "then") return (res: (v: unknown) => void) => res({ data, error: null });
        return (...a: unknown[]) => {
          log.push(`${table}.${m}(${a.map((x) => JSON.stringify(x)).join(",")})`);
          return chain(table);
        };
      },
    });
  return { db: { from: (t: string) => chain(t), rpc: async (n: string, a: unknown) => { log.push(`rpc.${n}(${JSON.stringify(a)})`); return { data: null, error: null }; } } as never, log };
}
const zc = (over: Partial<ZernioClient> = {}) => ({ createProfile: vi.fn(async () => ({ id: "PR1" })), listAccounts: vi.fn(async () => []), deleteAccount: vi.fn(async () => {}), deleteProfile: vi.fn(async () => {}), ...over }) as unknown as ZernioClient;
const acct = (id: string, status: "connected" | "disconnected") => ({ id, platform: "tiktok" as const, platformUserId: `u-${id}`, username: "me", status });

describe("socials via Zernio", () => {
  it("platformFromUrl", () => {
    expect(platformFromUrl(new Request("https://x.test/api/social/tiktok/connect"))).toBe("tiktok");
    expect(platformFromUrl(new Request("https://x.test/api/social/nope/connect"))).toBeNull();
  });

  it("ensureProfile reuses a stored profile, else creates once and stores it", async () => {
    const have = fakeDb({ zernio_profile_id: "OLD" });
    const z1 = zc();
    expect(await ensureProfile(have.db, z1, "u1")).toBe("OLD");
    expect(z1.createProfile).not.toHaveBeenCalled();

    const none = fakeDb({ zernio_profile_id: null });
    const z2 = zc();
    expect(await ensureProfile(none.db, z2, "u1")).toBe("PR1");
    expect(none.log.some((l) => l.startsWith('profiles.update({"zernio_profile_id":"PR1"})'))).toBe(true);
  });

  it("syncAccounts upserts live accounts, flags dead ones, requeues reconnect posts", async () => {
    const { db, log } = fakeDb([{ id: "row1", platform: "tiktok", social_account_id: "row1", slot_at: "2020-01-01T00:00:00Z", video_id: "v", videos: { game_id: "g" } }]);
    const z = zc({ listAccounts: vi.fn(async () => [acct("A1", "connected"), acct("A2", "disconnected")]) });
    expect(await syncAccounts(db, z, "u1", "PR1")).toEqual([{ platform: "tiktok", set: 1 }]);
    expect(log.some((l) => l.startsWith("social_accounts.update") && l.includes("needs_reconnect"))).toBe(true);
    const up = log.find((l) => l.startsWith("social_accounts.upsert"))!;
    expect(up).toContain('"zernio_account_id":"A1"');
    expect(up).not.toContain("A2");
    // its time has passed: next free slot, not "now"
    expect(log.some((l) => l.startsWith('posts.update({"status":"scheduled","social_account_id":"row1","slot_at":"2030-01-01T18:00:00.000Z"'))).toBe(true);
  });

  it("a post of another, still disconnected account is not moved to this one", async () => {
    const { db, log } = fakeDb([{ id: "row1", platform: "tiktok", social_account_id: "other", slot_at: "2020-01-01T00:00:00Z", video_id: "v", videos: { game_id: "g" } }]);
    await syncAccounts(db, zc({ listAccounts: vi.fn(async () => [acct("A1", "connected")]) }), "u1", "PR1");
    expect(log.some((l) => l.startsWith("posts.update"))).toBe(false);
  });

  it("login pages opened side by side leave one account per platform: the one we had", async () => {
    const { db, log } = fakeDb([{ id: "row1", platform: "tiktok", zernio_account_id: "A2", status: "active", set_no: 1, social_account_id: "other", video_id: "v", videos: { game_id: "g" } }]);
    const z = zc({ listAccounts: vi.fn(async () => [acct("A1", "connected"), acct("A2", "connected"), acct("A3", "connected")]) });
    await syncAccounts(db, z, "u1", "PR1");
    expect(vi.mocked(z.deleteAccount).mock.calls.flat()).toEqual(["A1", "A3"]);
    const up = log.find((l) => l.startsWith("social_accounts.upsert"))!;
    expect(up).toContain("A2");
    expect(up).not.toMatch(/A1|A3/);
  });

  describe("placeAccounts", () => {
    const row = (id: string, set_no: 1 | 2, status = "active") => ({ zernio_account_id: id, platform: "tiktok", platform_user_id: `u-${id}`, set_no, status });
    const place = (live: string[], known: ReturnType<typeof row>[], sets: number, set?: 1 | 2) => {
      const r = placeAccounts(live.map((id) => acct(id, "connected")), known, sets, set && { platform: "tiktok", set });
      return [r.keep.map((k) => `${k.a.id}:${k.set}`).join(" "), r.drop.map((a) => a.id).join(" ")];
    };
    it("Studio fills the set that was asked for, a third account is refused", () => {
      expect(place(["A"], [], 2, 2)).toEqual(["A:2", ""]);
      expect(place(["A", "B"], [row("A", 1)], 2, 2)).toEqual(["A:1 B:2", ""]);
      expect(place(["C", "A", "B"], [row("A", 1), row("B", 2)], 2, 1)).toEqual(["A:1 B:2", "C"]);
    });
    it("one set on the other plans, whatever was asked for", () => {
      expect(place(["A", "B"], [row("A", 1)], 1, 2)).toEqual(["A:1", "B"]);
      expect(place(["A"], [], 1, 2)).toEqual(["A:1", ""]);
    });
    it("after a downgrade a connected second account is not deleted behind the user's back", () => {
      expect(place(["A", "B"], [row("A", 1), row("B", 2)], 1, 1)).toEqual(["A:1 B:2", ""]);
    });
    it("a reconnected account goes back to its set, and one login never fills both sets", () => {
      expect(place(["A", "B"], [row("A", 1), row("B", 2, "needs_reconnect")], 2)).toEqual(["A:1 B:2", ""]);
      const twin = { ...acct("A9", "connected"), platformUserId: "u-A" };
      expect(placeAccounts([twin, acct("A", "connected")], [row("A", 1)], 2, { platform: "tiktok", set: 2 })).toMatchObject({ keep: [{ a: { id: "A" }, set: 1 }], drop: [{ id: "A9" }] });
    });
  });

  it("a post without an account waits for the set of its game", async () => {
    const post = { id: "p1", platform: "tiktok", set_no: 1, social_account_id: null, slot_at: "2030-01-01T00:00:00Z", video_id: "v", game_id: "g", videos: { game_id: "g" } };
    const run = async (social_set: number) => {
      const { db, log } = fakeDb([{ ...post, social_set }]);
      await syncAccounts(db, zc({ listAccounts: vi.fn(async () => [acct("A1", "connected")]) }), "u1", "PR1");
      return log.some((l) => l.startsWith("posts.update"));
    };
    expect([await run(1), await run(2)]).toEqual([true, false]);
  });

  it("disconnectAccounts deletes at Zernio then locally, and survives a Zernio failure", async () => {
    const { db, log } = fakeDb([{ id: "row1", zernio_account_id: "A1" }]);
    process.env.ZERNIO_API_KEY = ""; // no key: local rows still go
    expect(await disconnectAccounts(db, "u1")).toBe(1);
    expect(log).toContain('rpc.disconnect_socials({"p_user":"u1","p_accounts":["row1"]})'); // rows, stats and lessons in one transaction
  });
});
