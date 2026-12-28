import { beforeEach, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asService, makeDb, newUser } from "./setup";

let db: PGlite;
let u: string;
const svc = (sql: string, p: unknown[] = []) => asService(db, sql, p);
const paying = async (bought: boolean) => (await svc("select paying_users(array[$1::uuid], $2) as id", [u, bought])).length === 1;
const grant = (bucket: string, ref: string) => svc("select grant_credits($1, 1, $2, $3, null)", [u, bucket, ref]);
const social = async () => {
  await svc("insert into social_accounts(user_id, platform, platform_user_id, zernio_account_id, created_at) values ($1, 'tiktok', 'x', 'z', now() - interval '8 days')", [u]);
};
const stale = async () => (await svc("select * from stale_socials()")).length;

beforeEach(async () => { db = await makeDb(); u = await newUser(db, "u@x.com"); });

it("a payment that was given back no longer counts, a second one does", async () => {
  await social();
  await grant("trial", "t");
  expect(await paying(false)).toBe(false);
  expect(await stale()).toBe(1);
  await grant("pack", "paddle:txn_1");
  expect([await paying(true), await paying(false), await stale()]).toEqual([true, true, 0]);
  await svc("insert into billing_events(event_id, type, occurred_at) values ('refunded:txn_1', 'refund_marker', now())");
  expect([await paying(true), await paying(false), await stale()]).toEqual([false, false, 1]);
  await grant("pack", "paddle:txn_2:1");
  expect(await paying(true)).toBe(true);
});

it("videos given by hand let a user connect, but are not a payment", async () => {
  await grant("referral", "gift:1");
  expect([await paying(false), await paying(true)]).toEqual([true, false]);
});

it("a signed-in user cannot ask who pays", async () => {
  const r = await db.query("select has_function_privilege('authenticated', 'paying_users(uuid[], boolean)', 'execute') as x");
  expect(r.rows).toEqual([{ x: false }]);
});
