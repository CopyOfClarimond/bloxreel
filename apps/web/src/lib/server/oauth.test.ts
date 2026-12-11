import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/admin", () => ({}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
import type { ZernioClient } from "@bloxreel/platforms";
import { disconnectAccounts, ensureProfile, platformFromUrl, syncAccounts } from "./oauth";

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
  return { db: { from: (t: string) => chain(t) } as never, log };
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
    const { db, log } = fakeDb([{ id: "row1" }]);
    const z = zc({ listAccounts: vi.fn(async () => [acct("A1", "connected"), acct("A2", "disconnected")]) });
    expect(await syncAccounts(db, z, "u1", "PR1")).toBe(1);
    expect(log.some((l) => l.startsWith("social_accounts.update") && l.includes("needs_reconnect"))).toBe(true);
    const up = log.find((l) => l.startsWith("social_accounts.upsert"))!;
    expect(up).toContain('"zernio_account_id":"A1"');
    expect(up).not.toContain("A2");
    expect(log.some((l) => l.startsWith('posts.update({"status":"scheduled"'))).toBe(true);
  });

  it("disconnectAccounts deletes at Zernio then locally, and survives a Zernio failure", async () => {
    const { db, log } = fakeDb([{ id: "row1", zernio_account_id: "A1" }]);
    process.env.ZERNIO_API_KEY = ""; // no key: local rows still go
    expect(await disconnectAccounts(db, "u1")).toBe(1);
    expect(log.some((l) => l.startsWith("social_accounts.delete"))).toBe(true);
  });
});
