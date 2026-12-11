import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asAnon, asService, asUser, makeDb, newGame, newUser } from "./setup";

let db: PGlite;
let a: string, b: string, gameA: string, gameB: string;

beforeAll(async () => {
  db = await makeDb();
  a = await newUser(db, "a@x.com");
  b = await newUser(db, "b@x.com");
  gameA = await newGame(db, a, 1);
  gameB = await newGame(db, b, 2);
  for (const [u, g] of [[a, gameA], [b, gameB]]) {
    await asService(db, "insert into videos(user_id, game_id, type) values ($1,$2,'progression')", [u, g]);
    await asService(db, "select grant_credits($1::uuid, 1, 'pack', gen_random_uuid()::text, null)", [u]);
    await asService(db, "insert into social_accounts(user_id, platform, platform_user_id, zernio_account_id) values ($1,'youtube','p',gen_random_uuid()::text)", [u]);
    await asService(db, "insert into devices(user_id, name, install_id_hash, token_hash) values ($1,'pc','i',gen_random_uuid()::text)", [u]);
  }
  const v = await asService(db, "select id from videos where user_id = $1", [a]);
  await asService(db, "insert into posts(user_id, video_id, platform) values ($1,$2,'youtube')", [a, v[0].id]);
});

describe("RLS", () => {
  it.each(["games", "videos", "credit_ledger", "posts"])("user sees only own %s", async (t) => {
    const rows = await asUser(db, a, `select user_id from ${t}`);
    expect(rows.every((r) => r.user_id === a)).toBe(true);
    if (t !== "posts") expect(rows.length).toBeGreaterThan(0);
    const other = await asUser(db, b, `select user_id from ${t}`);
    expect(other.every((r) => r.user_id === b)).toBe(true);
  });

  it("sees own profile only", async () => {
    const rows = await asUser(db, a, "select id from profiles");
    expect(rows.map((r) => r.id)).toEqual([a]);
  });

  it.each([
    ["insert", "insert into games(user_id, universe_id, name, ownership_confirmed_at) select id, 99, 'x', now() from profiles limit 1"],
    ["update", "update games set name = 'x'"],
    ["delete", "delete from games"],
    ["insert", "insert into credit_ledger(user_id, delta, bucket, reason, ref) select id, 5, 'pack', 'x', 'hack' from profiles limit 1"],
    ["update", "update credit_ledger set delta = 100"],
    ["delete", "delete from credit_ledger"],
    ["update", "update profiles set is_admin = true"],
    ["delete", "delete from profiles"],
  ])("authenticated cannot %s: %s", async (_k, sql) => {
    await expect(asUser(db, a, sql)).rejects.toThrow(/permission denied/);
  });

  it("secret columns are not readable", async () => {
    await expect(asUser(db, a, "select zernio_account_id from social_accounts")).rejects.toThrow(/permission denied/);
    await expect(asUser(db, a, "select token_hash from devices")).rejects.toThrow(/permission denied/);
    expect((await asUser(db, a, "select handle, name from social_accounts, devices")).length).toBeGreaterThan(0);
  });

  it.each(["device_codes", "trial_claims", "hooks", "billing_events", "ai_usage"])("%s unreadable by authenticated", async (t) => {
    await expect(asUser(db, a, `select * from ${t}`)).rejects.toThrow(/permission denied/);
  });

  it("anon sees nothing", async () => {
    await expect(asAnon(db, "select * from games")).rejects.toThrow(/permission denied/);
    await expect(asAnon(db, "select * from profiles")).rejects.toThrow(/permission denied/);
  });

  it.each([
    "select reserve_video($1, gen_random_uuid(), true)",
    "select grant_credits($1, 1, 'pack', 'x', null)",
    "select claim_trial($1, 'e', 'i', 'u', 'ip')",
  ])("authenticated cannot execute: %s", async (sql) => {
    await expect(asUser(db, a, sql, [a])).rejects.toThrow(/permission denied/);
  });
});
