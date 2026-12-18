import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asService, asUser, makeDb, newGame, newUser } from "./setup";

let db: PGlite;
let u: string;
let g: string;
let n = 0;
/** The real numbers come from the plans (packages/jobs intro.ts); a short spacing keeps these tests short. */
const QUOTAS = { pro: { n: 3, every: 3 }, studio: { n: 6, every: 3 } };
const svc = (sql: string, p: unknown[] = []) => asService(db, sql, p);
const video = async (o: { game?: string; trial?: boolean; status?: string } = {}) =>
  (await svc("insert into videos(user_id, game_id, type, status, recipe, is_trial, master_key, created_at) values ($1,$2,'progression',$3,'{}',$4,'old.mp4', now() - interval '1 day' + make_interval(secs => $5)) returning id",
    [u, o.game ?? g, o.status ?? "ready", o.trial ?? false, ++n]))[0].id as string;
const claim = async (v: string) => (await svc("select claim_ai_intro($1,$2) as id", [v, QUOTAS]))[0].id as string | null;
const finish = async (job: string) => (await svc("select finish_ai_intro($1,'new.mp4','intro.mp4',5,24) as old", [job]))[0].old as string | null;
const subscribe = (plan: string, start = "now() - interval '2 days'", interval = "month") =>
  svc(`insert into subscriptions(user_id, paddle_subscription_id, plan, status, billing_interval, current_period_start, current_period_end)
       values ($1, gen_random_uuid()::text, $2, 'active', $3, ${start}, now() + interval '20 days')`, [u, plan, interval]);

beforeEach(async () => {
  db = await makeDb();
  u = await newUser(db, "u@x.com");
  g = await newGame(db, u);
});

describe("claim_ai_intro", () => {
  it("three a month on Pro, six on Studio, spaced out", async () => {
    const run = async () => {
      const got: number[] = [];
      for (let i = 1; i <= 21; i++) if (await claim(await video())) got.push(i);
      return got;
    };
    await subscribe("pro");
    expect(await run()).toEqual([1, 4, 7]);
    await svc("update subscriptions set plan = 'studio'"); // an upgrade adds the missing three, not six
    expect(await run()).toHaveLength(3);
  });

  it("videos finishing at once never share an intro, and a video gets one once", async () => {
    await subscribe("pro");
    const vs = [await video(), await video(), await video()];
    const ids = await Promise.all([...vs, ...vs].map(claim));
    expect(ids.filter(Boolean)).toHaveLength(1);
  });

  it("the last intro of the month cannot be claimed twice", async () => {
    await subscribe("pro");
    await svc("insert into ai_jobs(user_id, provider, status) select $1, 'higgsfield', 'completed' from generate_series(1,2)", [u]);
    const ids: (string | null)[] = [];
    const vs = [await video(), await video(), await video(), await video(), await video(), await video()];
    for (const r of await Promise.all(vs.map(claim))) ids.push(r);
    expect(ids.filter(Boolean)).toHaveLength(1);
  });

  it("a failed or dead intro is given back, a removed game's is not", async () => {
    await subscribe("pro");
    const job = await claim(await video());
    expect(await claim(await video())).toBeNull();
    await svc("update ai_jobs set status = 'failed' where id = $1", [job]);
    const again = await claim(await video());
    expect(again).not.toBeNull();
    await svc("update ai_jobs set created_at = now() - interval '2 hours' where id = $1", [again]);
    expect(await claim(await video())).not.toBeNull();
    await svc("update ai_jobs set status = 'completed' where status = 'pending'");
    await svc("select remove_game($1,$2)", [u, g]);
    expect((await svc("select count(*)::int as n from ai_jobs where status = 'completed'"))[0].n).toBe(2);
  });

  it("only Pro and Studio, only paid and checked videos, only where the game allows it", async () => {
    expect(await claim(await video())).toBeNull(); // no plan
    await subscribe("cheap");
    expect(await claim(await video())).toBeNull();
    await subscribe("pro");
    expect(await claim(await video({ trial: true }))).toBeNull();
    expect(await claim(await video({ status: "validating" }))).toBeNull();
    const off = await newGame(db, u, 2);
    await svc("update games set profile = '{\"contentSettings\":{\"allowAi\":false}}' where id = $1", [off]);
    expect(await claim(await video({ game: off }))).toBeNull();
    expect(await claim(await video())).not.toBeNull();
  });

  it("a yearly plan gets its intros every month", async () => {
    await subscribe("pro", "now() - interval '2 months 2 days'", "year");
    await svc("insert into ai_jobs(user_id, provider, status, created_at) select $1, 'higgsfield', 'completed', now() - interval '20 days' from generate_series(1,3)", [u]);
    expect(await claim(await video())).not.toBeNull();
  });

  it("users cannot call it", async () => {
    await expect(asUser(db, u, "select claim_ai_intro(gen_random_uuid(),'{}')")).rejects.toThrow(/permission denied/);
    await expect(asUser(db, u, "select finish_ai_intro(gen_random_uuid(),'a','b',1,1)")).rejects.toThrow(/permission denied/);
  });
});

describe("finish_ai_intro", () => {
  it("swaps the file, labels the video, and works once", async () => {
    await subscribe("pro");
    const v = await video();
    const job = (await claim(v))!;
    expect(await finish(job)).toBe("old.mp4");
    expect((await svc("select master_key, has_ai, duration_s from videos where id = $1", [v]))[0]).toEqual({ master_key: "new.mp4", has_ai: true, duration_s: 24 });
    expect(await finish(job)).toBeNull();
  });
  it("leaves a video alone that already moved on, and gives the intro back", async () => {
    await subscribe("pro");
    const v = await video();
    const job = (await claim(v))!;
    await svc("update videos set status = 'awaiting_approval' where id = $1", [v]);
    expect(await finish(job)).toBeNull();
    expect((await svc("select master_key, has_ai from videos where id = $1", [v]))[0]).toEqual({ master_key: "old.mp4", has_ai: false });
    expect((await svc("select status from ai_jobs where id = $1", [job]))[0].status).toBe("failed");
  });
});
