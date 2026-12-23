import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asService, makeDb, newGame, newUser } from "./setup";

let db: PGlite;
let u: string;
const svc = (sql: string, p: unknown[] = []) => asService(db, sql, p);
const uuid = async () => (await svc("select gen_random_uuid()::text as v"))[0].v as string;
const grant = (n: number, bucket: string, ref: string, expires: string | null = null) =>
  svc("select grant_credits($1,$2,$3,$4,$5) as ok", [u, n, bucket, ref, expires]);
const reserve = async (video: string, trial = false) =>
  (await svc("select reserve_video($1,$2,$3) as b", [u, video, trial]))[0].b as string;
const balance = async () => {
  const rows = await svc("select bucket, remaining from credit_balance($1)", [u]);
  return Object.fromEntries(rows.map((r) => [r.bucket, r.remaining]));
};
const days = (n: number) => new Date(Date.now() + n * 864e5).toISOString();

beforeEach(async () => {
  db = await makeDb();
  u = await newUser(db, "u@x.com");
});

describe("credits", () => {
  it("trigger creates profile", async () => {
    const r = await svc("select email from profiles where id = $1", [u]);
    expect(r[0].email).toBe("u@x.com");
  });

  it("spends plan first, then pack, balances correct", async () => {
    await grant(2, "plan", "p1", days(30));
    await grant(5, "pack", "k1");
    expect(await balance()).toEqual({ plan: 2, pack: 5 });
    expect(await reserve(await uuid())).toBe("plan");
    expect(await reserve(await uuid())).toBe("plan");
    expect(await reserve(await uuid())).toBe("pack");
    expect(await balance()).toEqual({ plan: 0, pack: 4 });
  });

  it("skips expired grants", async () => {
    await svc("insert into credit_ledger(user_id, delta, bucket, reason, ref, expires_at) values ($1,2,'plan','grant','old', now() - interval '1 day')", [u]);
    await grant(1, "pack", "k1");
    expect(await reserve(await uuid())).toBe("pack");
    expect(await balance()).toEqual({ pack: 0 });
  });

  it("reserving same video twice spends once", async () => {
    await grant(3, "pack", "k1");
    const v = await uuid();
    expect(await reserve(v)).toBe("pack");
    expect(await reserve(v)).toBe("pack");
    expect(await balance()).toEqual({ pack: 2 });
  });

  it("no credits errors", async () => {
    await expect(reserve(await uuid())).rejects.toThrow(/no_credits/);
  });

  it("trial credit only used when allowed", async () => {
    await grant(1, "trial", "t1");
    await expect(reserve(await uuid())).rejects.toThrow(/no_credits/);
    expect(await reserve(await uuid(), true)).toBe("trial");
  });

  it("refund once restores 1, second returns false", async () => {
    await grant(1, "pack", "k1");
    const v = await uuid();
    await reserve(v);
    expect((await svc("select refund_video($1) as r", [v]))[0].r).toBe(true);
    expect(await balance()).toEqual({ pack: 1 });
    expect((await svc("select refund_video($1) as r", [v]))[0].r).toBe(false);
    expect(await balance()).toEqual({ pack: 1 });
    await expect(reserve(v)).rejects.toThrow(/already_refunded/);
    expect(await balance()).toEqual({ pack: 1 });
  });

  it("refund of unknown video returns false", async () => {
    expect((await svc("select refund_video($1) as r", [await uuid()]))[0].r).toBe(false);
  });

  it("grant same ref twice inserts once", async () => {
    expect((await grant(2, "pack", "same"))[0].ok).toBe(true);
    expect((await grant(2, "pack", "same"))[0].ok).toBe(false);
    expect(await balance()).toEqual({ pack: 2 });
  });

  it("grant rejects non-positive amount", async () => {
    await expect(grant(0, "pack", "z")).rejects.toThrow(/bad_amount/);
  });

  it("blocked user cannot reserve", async () => {
    await grant(1, "pack", "k1");
    await svc("update profiles set blocked_at = now() where id = $1", [u]);
    await expect(reserve(await uuid())).rejects.toThrow(/blocked/);
  });

  it("a refund after the month is over: only with a recipe, on the running plan or its own 35 days, once", async () => {
    const g = await newGame(db, u);
    const make = async (status: string) => (await svc("insert into videos(user_id, game_id, type, status) values ($1,$2,'progression',$3) returning id", [u, g, status]))[0].id as string;
    const refund = async (v: string) => (await svc("select refund_video($1) as r", [v]))[0].r;
    await grant(3, "plan", "old", days(1));
    const [unused, filmed, late] = [await make("uploading"), await make("uploading"), await make("uploading")];
    for (const v of [unused, filmed, late]) await reserve(v);
    await svc("update videos set recipe = '{}' where id in ($1, $2)", [filmed, late]); // a started upload alone can be faked
    await svc("update credit_ledger set expires_at = now() - interval '1 minute' where ref = 'old'");
    expect(await refund(unused)).toBe(true);
    expect(await balance()).toEqual({}); // no rolling over
    expect(await refund(late)).toBe(true); // no running plan: its own grant
    expect(await refund(late)).toBe(false);
    expect(await balance()).toEqual({ referral: 1 });
    await grant(2, "plan", "new", days(30));
    expect(await refund(filmed)).toBe(true);
    expect(await refund(filmed)).toBe(false);
    expect(await balance()).toEqual({ plan: 3, referral: 1 });
  });

  it("storage_used ignores failed videos", async () => {
    const g = await newGame(db, u);
    await svc("insert into videos(user_id, game_id, type, bytes, status) values ($1,$2,'progression',100,'ready'), ($1,$2,'progression',50,'failed')", [u, g]);
    expect(Number((await svc("select storage_used($1) as s", [u]))[0].s)).toBe(100);
  });
});
