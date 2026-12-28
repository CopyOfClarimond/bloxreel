import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { AI_CAPS_USD, FREE, PLAN_IDS, socialSets, VIDEOS_PER_MONTH } from "../../shared/src/plans";
import { SUPABASE_DEFAULTS, asService, asUser, makeDb, migrate, newGame, newUser } from "./setup";

let db: PGlite;
let u: string;
const svc = (sql: string, p: unknown[] = []) => asService(db, sql, p);
const one = async (sql: string, p: unknown[] = []) => (await svc(sql, p))[0]!;
const left = async (who = u) => (await one("select coalesce(sum(remaining),0)::int n from credit_balance($1)", [who])).n as number;
const subscribe = (plan: string, ago = "10 days", interval = "month", id = "sub_1") =>
  svc(`insert into subscriptions(user_id, paddle_subscription_id, plan, status, billing_interval, current_period_start, current_period_end)
       values ($1,$2,$3,'active',$4, now() - $5::interval, now() - $5::interval + $6::interval)`, [u, id, plan, interval, ago, interval === "year" ? "1 year" : "30 days"]);
const video = async (g: string, status = "awaiting_approval") => (await one("insert into videos(user_id, game_id, type, status) values ($1,$2,'progression',$3) returning id", [u, g, status])).id as string;
const account = async (platform: string, set = 1, status = "active") =>
  (await one("insert into social_accounts(user_id, platform, platform_user_id, zernio_account_id, set_no, status) values ($1,$2,$3,$3,$4,$5) returning id", [u, platform, `${platform}${set}-${Math.random()}`, set, status])).id as string;

describe("upgrade of a database with data", () => {
  it("keeps every row, tops up old free accounts, and settles double accounts", async () => {
    const OLD = (f: string) => f < "20261219";
    db = await makeDb(SUPABASE_DEFAULTS, OLD);
    const users: Record<string, string> = {};
    for (const n of ["claimed", "used", "payer", "fresh", "blocked"]) {
      u = users[n] = await newUser(db, `${n}@x.com`);
      // one network each: only 3 claims a day are allowed on one
      if (n !== "fresh") expect((await one("select claim_trial($1,$2,$2,$2,$2) ok", [u, n])).ok).toBe(true);
    }
    await svc("select reserve_video($1, gen_random_uuid(), true)", [users.used]);
    await svc("select grant_credits($1, 30, 'plan', 'paddle:t1', now() + interval '20 days')", [users.payer]);
    await svc("update profiles set blocked_at = now() where id = $1", [users.blocked]);
    u = users.payer!;
    await subscribe("pro");
    const g = await newGame(db, u);
    await svc("insert into game_post_settings(game_id, user_id) values ($1,$2)", [g, u]);
    const acc = (id: string, at: string) => svc("insert into social_accounts(user_id, platform, platform_user_id, created_at) values ($1,'tiktok',$2,$3)", [u, id, at]);
    await acc("older", "2026-12-01");
    await acc("newer", "2026-12-02");

    await migrate(db, (f) => !OLD(f));

    const bal = async () => Object.fromEntries(await Promise.all(Object.entries(users).map(async ([n, id]) => [n, await left(id)])));
    expect(await bal()).toEqual({ claimed: 3, used: 2, payer: 31, fresh: 0, blocked: 1 });
    expect(await svc("select platform_user_id, status, set_no from social_accounts order by created_at")).toEqual([
      { platform_user_id: "older", status: "needs_reconnect", set_no: 1 }, { platform_user_id: "newer", status: "active", set_no: 1 }]);
    expect((await one("select social_set s from game_post_settings")).s).toBe(1);
    expect((await one("select plan from subscriptions")).plan).toBe("pro");
    const open = (await db.query(`select p.oid::regprocedure::text f from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))`)).rows;
    expect(open).toEqual([]);
    expect(await asUser(db, users.payer!, "select set_no from social_accounts")).toHaveLength(2);
  });
});

describe("on the full schema", () => {
  beforeEach(async () => {
    db = await makeDb();
    u = await newUser(db, "u@x.com");
  });

  it("knows Studio and no other new plan", async () => {
    await subscribe("studio");
    await expect(subscribe("gold", "1 day", "month", "sub_2")).rejects.toThrow(/subscriptions_plan_check/);
  });

  it("one claim = 3 free videos on the same PC and game, a fourth is refused", async () => {
    expect((await one("select claim_trial($1,'e','i','g','ip') ok", [u])).ok).toBe(true);
    for (let i = 0; i < FREE.videos; i++) expect((await one("select reserve_video($1, gen_random_uuid(), true) b", [u])).b).toBe("trial");
    await expect(svc("select reserve_video($1, gen_random_uuid(), true)", [u])).rejects.toThrow(/no_credits/);
    expect((await one("select claim_trial($1,'e','i','g','ip') ok", [u])).ok).toBe(false);
  });

  it("yearly plans get their own number every month", async () => {
    for (const [plan, n] of Object.entries(VIDEOS_PER_MONTH)) {
      u = await newUser(db, `${plan}@x.com`);
      await subscribe(plan, "70 days", "year", `y_${plan}`);
      await svc("select grant_yearly_credits($1)", [VIDEOS_PER_MONTH]);
      expect(await left()).toBe(n);
    }
  });

  describe("grant_upgrade_credits", () => {
    const up = async (plan: "pro" | "studio") =>
      (await one("select grant_upgrade_credits($1,'sub_1',$2,$3,'upgrade:t2') n", [u, plan, VIDEOS_PER_MONTH[plan]])).n as number;
    it("adds the extra videos for the days left, once per plan and month", async () => {
      await subscribe("cheap", "15 days");
      await svc("select grant_credits($1,30,'plan','paddle:t1', now() + interval '15 days')", [u]);
      await svc("update credit_ledger set created_at = now() - interval '15 days'");
      expect(await up("studio")).toBe(45); // half of the 90 more, like half of the price
      expect(await up("studio")).toBe(0);
      expect(await up("pro")).toBe(0); // back down: nothing
      expect(await left()).toBe(75);
      expect((await one("select bool_and(expires_at < now() + interval '16 days') ok from credit_ledger")).ok).toBe(true);
    });
    it("a yearly plan counts the current month only", async () => {
      await subscribe("cheap", "75 days", "year");
      await svc("select grant_yearly_credits($1)", [VIDEOS_PER_MONTH]);
      const n = await up("pro");
      expect(n).toBeGreaterThan(10);
      expect(n).toBeLessThan(20);
    });
    it("nothing for someone else's or an ended subscription", async () => {
      expect(await up("pro")).toBe(0);
      await subscribe("cheap", "40 days");
      expect(await up("pro")).toBe(0);
    });
  });

  describe("AI budget", () => {
    const hold = (v: string) => svc("select * from ai_hold($1,$2,0.1,0.25,$3,1000)", [u, v, AI_CAPS_USD]);
    const spend = (usd: number, ago = "0 days") => svc("insert into ai_usage(user_id, provider, model, cost_usd, created_at) values ($1,'x','x',$2, now() - $3::interval)", [u, usd, ago]);
    const room = async () => Number((await one("select ai_left($1,$2) n", [u, AI_CAPS_USD])).n);
    it("every plan has its own cap", async () => {
      expect(await room()).toBe(2);
      await svc("select grant_credits($1,10,'pack','paddle:p',null)", [u]);
      expect(await room()).toBe(3);
      await subscribe("cheap");
      for (const [plan, cap] of ["cheap", "pro", "studio"].map((x) => [x, AI_CAPS_USD[x as "cheap"]] as const)) {
        await svc("update subscriptions set plan = $1", [plan]);
        expect(await room()).toBe(cap);
      }
      await svc("update subscriptions set status = 'canceled'");
      expect(await room()).toBe(3);
    });
    it("the month starts on the billing day, when the videos arrive", async () => {
      await subscribe("cheap", "2 days");
      await spend(2.9, "3 days");
      expect(await room()).toBe(AI_CAPS_USD.cheap);
      await spend(1, "1 day");
      expect(await room()).toBe(AI_CAPS_USD.cheap - 1);
    });
    it("a used pack video adds its share, a refunded one takes it back", async () => {
      await subscribe("cheap");
      await svc("select grant_credits($1,10,'pack','paddle:p',null)", [u]);
      expect(await room()).toBe(AI_CAPS_USD.cheap);
      const grant = (await one("select id from credit_ledger where ref = 'paddle:p'")).id;
      const entry = (delta: number) => svc("insert into credit_ledger(user_id, delta, bucket, reason, ref, grant_id) values ($1,$2,'pack','x',gen_random_uuid()::text,$3)", [u, delta, grant]);
      await entry(-1); await entry(-1);
      expect(await room()).toBeCloseTo(AI_CAPS_USD.cheap + 2 * AI_CAPS_USD.pack);
      await entry(1);
      expect(await room()).toBeCloseTo(AI_CAPS_USD.cheap + AI_CAPS_USD.pack);
    });
    it("stops at the video's cap and at the plan's cap", async () => {
      await subscribe("cheap");
      const v = await video(await newGame(db, u), "recording");
      expect(Number((await hold(v))[0]!.left_usd)).toBe(0.25);
      expect(Number((await hold(v))[0]!.left_usd)).toBeCloseTo(0.15);
      await spend(AI_CAPS_USD.cheap - 0.25);
      expect(Number((await hold(v))[0]!.left_usd)).toBeCloseTo(0.05);
      expect(await hold(v)).toEqual([]);
      await svc("update subscriptions set plan = 'pro'");
      expect(await hold(await video(await newGame(db, u, 2), "recording"))).toHaveLength(1);
    });
  });

  describe("add_game", () => {
    const add = (universe: number, max: number) => svc("select add_game($1,$2,5,'G','Europe/Berlin',$3) id", [u, universe, max]);
    it("stops at the plan's number, counts and adds in one step, and saves the timezone", async () => {
      await account("youtube");
      await account("tiktok", 2);
      await add(1, 2);
      await expect(add(1, 2)).rejects.toThrow(/already_added/);
      const r = await Promise.allSettled([add(2, 2), add(3, 2), add(4, 2)]);
      expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      await expect(add(5, 2)).rejects.toThrow(/game_limit/);
      await add(5, 3); // upgraded
      expect(await one("select platforms, timezone, social_set from game_post_settings limit 1")).toEqual({ platforms: ["youtube"], timezone: "Europe/Berlin", social_set: 1 });
      await expect(asUser(db, u, "select add_game($1,9,5,'G','UTC',99)", [u])).rejects.toThrow(/permission denied/);
    });
  });

  describe("social sets", () => {
    const approve = (v: string) => svc("select approve_videos($1,$2,null)", [u, JSON.stringify([{ videoId: v, slotAt: new Date(Date.now() + 5 * 3_600_000).toISOString() }])]);
    const accountOf = async (v: string) => (await one("select social_account_id a from posts where video_id = $1 and platform = 'youtube'", [v])).a as string;
    const game = async (universe: number, set: number) => {
      const g = await newGame(db, u, universe);
      await svc("insert into game_post_settings(game_id, user_id, social_set) values ($1,$2,$3)", [g, u, set]);
      return g;
    };
    it("the database agrees with the plans", async () => {
      expect((await one("select social_sets($1) n", [u])).n).toBe(socialSets(null));
      await subscribe("cheap");
      for (const p of PLAN_IDS) {
        await svc("update subscriptions set plan = $1", [p]);
        expect((await one("select social_sets($1) n", [u])).n).toBe(socialSets(p));
      }
    });
    it("one active account per platform and set", async () => {
      await account("youtube", 1);
      await account("youtube", 2);
      await account("youtube", 1, "needs_reconnect");
      await expect(account("youtube", 2)).rejects.toThrow(/one_per_set/);
      await expect(account("youtube", 3)).rejects.toThrow(/check/);
    });
    it("each game posts to its own set, never to the other one", async () => {
      await subscribe("studio");
      const a1 = await account("youtube", 1), a2 = await account("youtube", 2);
      const v1 = await video(await game(1, 1)), v2 = await video(await game(2, 2));
      await approve(v1);
      await approve(v2);
      expect([await accountOf(v1), await accountOf(v2)]).toEqual([a1, a2]);
      // "post now" after a failure
      await svc("update posts set status = 'failed', social_account_id = null");
      for (const v of [v1, v2]) await svc("select set_slots($1,$2,true)", [u, JSON.stringify([{ videoId: v, slotAt: new Date().toISOString() }])]);
      expect([await accountOf(v1), await accountOf(v2)]).toEqual([a1, a2]);
    });
    it("without Studio a game on set 2 waits instead of posting on set 1's channel", async () => {
      await subscribe("pro");
      await account("youtube", 1);
      await account("youtube", 2);
      const v = await video(await game(1, 2));
      await expect(approve(v)).rejects.toThrow(/set_locked/);
      await svc("update game_post_settings set social_set = 1");
      await approve(v);
    });
  });
});
