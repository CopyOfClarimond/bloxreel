import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asService, makeDb, newGame, newUser } from "./setup";

let db: PGlite;
beforeAll(async () => {
  db = await makeDb();
});

describe("batches", () => {
  it("second running batch violates unique index; done + running ok", async () => {
    const u = await newUser(db, "a@x.com");
    const g = await newGame(db, u);
    const ins = (status: string) =>
      asService(db, "insert into batches(user_id, game_id, requested, status) values ($1,$2,3,$3)", [u, g, status]);
    await ins("done");
    await ins("running");
    await expect(ins("running")).rejects.toThrow(/batches_one_running|unique/);
  });
});

describe("cascade", () => {
  it("deleting the auth user removes everything", async () => {
    const u = await newUser(db, "c@x.com");
    const g = await newGame(db, u, 7);
    await asService(db, "insert into videos(user_id, game_id, type) values ($1,$2,'progression')", [u, g]);
    await asService(db, "select grant_credits($1, 1, 'pack', 'cascade', null)", [u]);
    await db.query("delete from auth.users where id = $1", [u]);
    for (const [t, col] of [["profiles", "id"], ["games", "user_id"], ["videos", "user_id"], ["credit_ledger", "user_id"]]) {
      const r = await db.query<{ n: number }>(`select count(*)::int as n from ${t} where ${col} = $1`, [u]);
      expect(r.rows[0].n, t).toBe(0);
    }
  });
});
