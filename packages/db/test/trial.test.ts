import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asService, makeDb, newUser } from "./setup";

let db: PGlite;
const claim = async (u: string, email: string, install: string, universe: string, ip: string) =>
  (await asService(db, "select claim_trial($1,$2,$3,$4,$5) as ok", [u, email, install, universe, ip]))[0].ok as boolean;

beforeEach(async () => {
  db = await makeDb();
});

describe("claim_trial", () => {
  it("first claim true and grants 1 trial credit", async () => {
    const u = await newUser(db, "a@x.com");
    expect(await claim(u, "e1", "i1", "u1", "ip")).toBe(true);
    const r = await asService(db, "select bucket, remaining from credit_balance($1)", [u]);
    expect(r).toEqual([{ bucket: "trial", remaining: 1 }]);
  });

  it("same user again false", async () => {
    const u = await newUser(db, "a@x.com");
    await claim(u, "e1", "i1", "u1", "ip");
    expect(await claim(u, "e2", "i2", "u2", "ip2")).toBe(false);
  });

  it("same install hash false", async () => {
    await claim(await newUser(db, "a@x.com"), "e1", "i1", "u1", "ip");
    expect(await claim(await newUser(db, "b@x.com"), "e2", "i1", "u2", "ip2")).toBe(false);
  });

  it("same universe false", async () => {
    await claim(await newUser(db, "a@x.com"), "e1", "i1", "u1", "ip");
    expect(await claim(await newUser(db, "b@x.com"), "e2", "i2", "u1", "ip2")).toBe(false);
  });

  it("4th claim from same ip24 within 24h false", async () => {
    for (let n = 1; n <= 3; n++) {
      expect(await claim(await newUser(db, `u${n}@x.com`), `e${n}`, `i${n}`, `u${n}`, "ip")).toBe(true);
    }
    expect(await claim(await newUser(db, "u4@x.com"), "e4", "i4", "u4", "ip")).toBe(false);
  });

  it("claims survive account deletion", async () => {
    const u1 = await newUser(db, "a@x.com");
    await claim(u1, "e1", "i1", "u1", "ip");
    await db.query("delete from auth.users where id = $1", [u1]);
    expect((await asService(db, "select count(*)::int as n from trial_claims"))[0].n).toBe(4);
    expect(await claim(await newUser(db, "a@x.com"), "e1", "i9", "u9", "ip9")).toBe(false);
  });
});
