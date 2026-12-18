import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { SUPABASE_DEFAULTS, asAnon, asService, asUser, makeDb, migrate, newGame, newUser } from "./setup";

let db: PGlite;
const svc = (sql: string, p: unknown[] = []) => asService(db, sql, p);
const FIRST = (f: string) => f.startsWith("20261211");

/** A user with one published post per platform of each video, stats on all of them. */
async function poster(platforms: string[], videos = 1) {
  const u = await newUser(db, `${Math.random()}@x.com`), g = await newGame(db, u);
  const acc: Record<string, string> = {}, posts: Record<string, string[]> = {}, vids: string[] = [];
  for (const p of platforms) {
    acc[p] = (await svc("insert into social_accounts(user_id, platform, platform_user_id, zernio_account_id) values ($1,$2,$3,$3) returning id", [u, p, `${p}-${u}`]))[0].id;
    posts[p] = [];
  }
  for (let i = 0; i < videos; i++) {
    const v = (await svc("insert into videos(user_id, game_id, type, status) values ($1,$2,'progression','posted') returning id", [u, g]))[0].id as string;
    vids.push(v);
    for (const p of platforms) {
      const id = (await svc("insert into posts(user_id, video_id, platform, status, social_account_id, slot_at) values ($1,$2,$3,'published',$4,now()) returning id", [u, v, p, acc[p]]))[0].id as string;
      await svc("insert into post_stats(post_id, user_id, checkpoint, metrics) values ($1,$2,'24h','{\"views\":5}')", [id, u]);
      posts[p]!.push(id);
    }
  }
  return { u, g, acc, posts, vids };
}

describe("upgrade of a database that stopped at the first three migrations", () => {
  it("applies the rest over real rows, keeps them, and leaves nothing open", async () => {
    db = await makeDb(SUPABASE_DEFAULTS, FIRST);
    const a = await poster(["youtube", "tiktok"], 2), b = await newUser(db, "b@x.com");
    await svc("update social_accounts set status = 'needs_reconnect' where id = $1", [a.acc.youtube]);
    await svc("delete from social_accounts where id = $1", [a.acc.tiktok]); // disconnected with the old code: stats stayed
    await svc("insert into lessons(game_id, user_id, text, confidence) values ($1,$2,'old lesson',0.5)", [a.g, a.u]);
    await svc("insert into subscriptions(user_id, paddle_subscription_id, plan, billing_interval, status) values ($1,'s1','pro','year','active')", [a.u]);
    await svc("select grant_credits($1, 3, 'pack', 'r1', null)", [a.u]);
    await svc("insert into moments(video_id, user_id, clip_key, start_s, end_s) values ($1,$2,'k',0,5)", [a.vids[0], a.u]);
    await svc("insert into ai_usage(user_id, video_id, provider, model, cost_usd) values ($1,$2,'anthropic','m',0.1)", [a.u, a.vids[0]]);
    await svc("insert into ai_jobs(user_id, video_id, provider, secret_hash) values ($1,$2,'higgsfield','h')", [a.u, a.vids[0]]);

    await migrate(db, (f) => !FIRST(f));

    const n = async (t: string) => (await svc(`select count(*)::int n from ${t}`))[0].n as number;
    expect([await n("videos"), await n("posts"), await n("lessons"), await n("moments"), await n("ai_jobs"), await n("subscriptions")]).toEqual([2, 4, 1, 1, 1, 1]);
    expect((await svc("select sum(remaining)::int n from credit_balance($1)", [a.u]))[0].n).toBe(3);
    expect(await svc("select p.platform, count(*)::int n from post_stats s join posts p on p.id = s.post_id group by 1")).toEqual([{ platform: "youtube", n: 2 }]);
    expect((await svc("select dead_since is not null d from social_accounts"))[0].d).toBe(true);
    const tokens = await svc("select email_token from profiles");
    expect(new Set(tokens.map((t) => t.email_token)).size).toBe(2); // one each, also for people who signed up before
    expect(await asUser(db, b, "select * from videos")).toEqual([]);
    const open = (await db.query(`select p.oid::regprocedure::text f from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))`)).rows;
    expect(open).toEqual([]);
    await expect(asAnon(db, "select email_token from profiles")).rejects.toThrow(/permission denied/);
  });
});

describe("on the full schema", () => {
  beforeAll(async () => { db = await makeDb(SUPABASE_DEFAULTS); });

  it("disconnecting removes that account's numbers and what rests on them, and nothing else", async () => {
    const x = await poster(["youtube", "tiktok"], 3), other = await poster(["youtube"]);
    const ev = (ps: string[]) => JSON.stringify(x.vids.map((v, i) => ({ videoId: v, postIds: ps.map((p) => x.posts[p]![i]), views: 10, score: 1 })));
    const lesson = (text: string, e: string, source = "ai") => svc("insert into lessons(game_id, user_id, text, confidence, evidence, source) values ($1,$2,$3,0.5,$4,$5)", [x.g, x.u, text, e, source]);
    await lesson("only youtube", ev(["youtube"]));
    await lesson("only tiktok", ev(["tiktok"]));
    await lesson("both, plain words", ev(["youtube", "tiktok"]));
    await lesson("both, 2.1x the views", ev(["youtube", "tiktok"]));
    await lesson("both, computed", ev(["youtube", "tiktok"]), "stats");
    await svc("update posts set drops = '[]' where user_id = $1", [x.u]);
    await svc("update games set studied_at = '2026-12-16T12:00:00Z' where id = $1", [x.g]);
    const wait = (await svc("insert into videos(user_id, game_id, type, status) values ($1,$2,'progression','approved') returning id", [x.u, x.g]))[0].id;
    await svc("insert into posts(user_id, video_id, platform, status, social_account_id, slot_at) values ($1,$2,'youtube','scheduled',$3,now())", [x.u, wait, x.acc.youtube]);

    expect((await svc("select disconnect_socials($1,$2) n", [other.u, [x.acc.youtube]]))[0].n).toBe(0); // not yours
    expect((await svc("select disconnect_socials($1,$2) n", [x.u, [x.acc.youtube]]))[0].n).toBe(1);

    const stats = (u: string) => svc("select distinct p.platform from post_stats s join posts p on p.id = s.post_id where s.user_id = $1", [u]);
    expect(await stats(x.u)).toEqual([{ platform: "tiktok" }]);
    expect(await stats(other.u)).toEqual([{ platform: "youtube" }]);
    expect(await svc("select distinct platform from posts where user_id = $1 and drops is not null", [x.u])).toEqual([{ platform: "tiktok" }]);
    expect((await svc("select status from posts where video_id = $1", [wait]))[0].status).toBe("needs_reconnect");
    const left = await svc("select text, evidence from lessons where user_id = $1 order by text", [x.u]);
    expect(left.map((l) => l.text)).toEqual(["both, plain words", "only tiktok"]);
    expect(left[0].evidence).toEqual(x.vids.map((v, i) => ({ videoId: v, postIds: [x.posts.tiktok![i]] })));
    // a study that had already read the old numbers can no longer save
    expect((await svc("select save_study($1,'2026-12-16T12:00:00Z',now(),'[]','{}','[]') ok", [x.g]))[0].ok).toBe(false);
  });

  it("stats saved by a run that was busy during the disconnect are swept", async () => {
    const x = await poster(["tiktok"]);
    await svc("select disconnect_socials($1,$2)", [x.u, [x.acc.tiktok]]);
    await svc("insert into post_stats(post_id, user_id, checkpoint, metrics) values ($1,$2,'72h','{}')", [x.posts.tiktok![0], x.u]);
    await svc("select forget_orphan_stats()");
    expect(await svc("select id from post_stats where user_id = $1", [x.u])).toEqual([]);
  });

  it("stale accounts: dead YouTube logins after 3 weeks, and people who never paid after a week", async () => {
    const paid = await poster(["youtube", "tiktok"]), free = await poster(["tiktok"]);
    await svc("select grant_credits($1, 1, 'plan', gen_random_uuid()::text, null)", [paid.u]);
    await svc("select grant_credits($1, 1, 'trial', gen_random_uuid()::text, null)", [free.u]);
    const stale = async () => (await svc("select id from stale_socials() where user_id = any($1)", [[paid.u, free.u]])).map((r) => r.id);
    expect(await stale()).toEqual([]);
    await svc("update social_accounts set created_at = now() - interval '8 days' where user_id = any($1)", [[paid.u, free.u]]);
    expect(await stale()).toEqual([free.acc.tiktok]);
    await svc("update social_accounts set status = 'needs_reconnect' where user_id = $1", [paid.u]);
    await svc("update social_accounts set dead_since = now() - interval '22 days' where user_id = $1", [paid.u]);
    expect((await stale()).sort()).toEqual([free.acc.tiktok, paid.acc.youtube].sort());
    await svc("update social_accounts set status = 'active' where user_id = $1", [paid.u]); // reconnected: the clock stops
    expect(await stale()).toEqual([free.acc.tiktok]);
  });

  it("a crashed AI call frees its booking after 15 minutes", async () => {
    const x = await poster([], 1);
    await svc("select grant_credits($1, 1, 'pack', gen_random_uuid()::text, null)", [x.u]);
    const hold = () => svc("select * from ai_hold($1,$2,0.4,0.6,'{\"free\":2,\"none\":40,\"cheap\":40,\"pro\":40}',1000)", [x.u, x.vids[0]]);
    await hold();
    await hold();
    expect(await hold()).toEqual([]);
    await svc("update ai_usage set created_at = now() - interval '16 minutes' where user_id = $1", [x.u]);
    expect(Number((await hold())[0]!.left_usd)).toBe(0.6);
  });

  it("a refund asked for while the recipe is being written counts against the daily limit", async () => {
    const x = await poster([], 1);
    await svc("select grant_credits($1, 5, 'pack', gen_random_uuid()::text, null)", [x.u]);
    const made = async () => {
      const v = (await svc("insert into videos(user_id, game_id, type, status) values ($1,$2,'progression','uploading') returning id", [x.u, x.g]))[0].id;
      await svc("select reserve_video($1,$2,false)", [x.u, v]);
      await svc("select ai_hold($1,$2,0.4,0.6,'{\"free\":2,\"none\":40,\"cheap\":40,\"pro\":40}',1000)", [x.u, v]);
      return v;
    };
    const left = async () => (await svc("select sum(remaining)::int n from credit_balance($1)", [x.u]))[0].n;
    expect((await svc("select close_video($1,'{uploading}','refunded',null,0) r", [await made()]))[0].r).toBe("capped");
    await made();
    expect(await left()).toBe(3);
    await svc("select remove_game($1,$2)", [x.u, x.g]);
    expect(await left()).toBe(3);
  });

  it("a refunded year gives no more monthly videos; the next paid year does", async () => {
    const u = await newUser(db, "y@x.com");
    await svc(`insert into subscriptions(user_id, paddle_subscription_id, plan, billing_interval, status, current_period_start, current_period_end, refunded_at)
      values ($1,'sy','pro','year','active', now() - interval '70 days', now() + interval '295 days', now() - interval '40 days')`, [u]);
    const run = async () => (await svc("select grant_yearly_credits('{\"cheap\":30,\"pro\":30}') n"))[0].n;
    expect(await run()).toBe(0);
    await svc("update subscriptions set refunded_at = now() - interval '80 days' where paddle_subscription_id = 'sy'");
    expect(await run()).toBe(1);
  });

  it("the free video still works and stops at 3 per network", async () => {
    const claim = async (i: number) => (await svc("select claim_trial($1,$2,$3,$4,'net') ok", [await newUser(db, `t${i}@x.com`), `e${i}`, `i${i}`, `g${i}`]))[0].ok;
    expect([await claim(1), await claim(2), await claim(3), await claim(4)]).toEqual([true, true, true, false]);
  });
});
