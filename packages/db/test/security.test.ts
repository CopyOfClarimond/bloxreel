import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { SUPABASE_DEFAULTS, asAnon, asService, asUser, makeDb, newGame, newUser, type Rows } from "./setup";

let db: PGlite;
const svc = (sql: string, p: unknown[] = []): Promise<Rows> => asService(db, sql, p);
beforeAll(async () => {
  db = await makeDb(SUPABASE_DEFAULTS);
});

describe("nothing is open by accident (checks every migration, future ones too)", () => {
  it("every table has RLS, and the API roles can write to none and anon can read none", async () => {
    const t = (await db.query<{ t: string; rls: boolean; w: boolean; r: boolean }>(`
      select c.oid::regclass::text t, c.relrowsecurity rls,
        bool_or(has_table_privilege(x.role, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE') or has_any_column_privilege(x.role, c.oid, 'INSERT, UPDATE')) w,
        has_any_column_privilege('anon', c.oid, 'SELECT') r
      from pg_class c cross join (values ('anon'), ('authenticated')) x(role)
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p','v','m','f') group by 1, 2, c.oid`)).rows;
    expect(t.length).toBeGreaterThan(20);
    expect(t.filter((x) => !x.rls || x.w || x.r)).toEqual([]);
  });
  it("no function in public can be called with the public key", async () => {
    const f = (await db.query(`select p.oid::regprocedure::text f from pg_proc p where p.pronamespace = 'public'::regnamespace
      and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))`)).rows;
    expect(f).toEqual([]);
  });
  it("security definer functions pin their search_path", async () => {
    const f = (await db.query(`select p.oid::regprocedure::text f from pg_proc p where p.pronamespace = 'public'::regnamespace
      and p.prosecdef and not coalesce(p.proconfig::text, '') like '%search_path=%'`)).rows;
    expect(f).toEqual([]);
  });
  it("a table or function someone forgets to lock is still closed", async () => {
    await db.exec("create table public.oops(id int); create function public.oops_fn() returns int language sql as 'select 1'");
    await expect(asAnon(db, "select * from oops")).rejects.toThrow(/permission denied/);
    await expect(asAnon(db, "select oops_fn()")).rejects.toThrow(/permission denied/);
    await db.exec("drop table public.oops; drop function public.oops_fn()");
  });
  it("another user's rows are invisible on every readable table", async () => {
    const a = await newUser(db, "a@x.com"), b = await newUser(db, "b@x.com");
    const g = await newGame(db, a);
    const [v] = await svc("insert into videos(user_id, game_id, type) values ($1,$2,'progression') returning id", [a, g]);
    const [p] = await svc("insert into posts(user_id, video_id, platform) values ($1,$2,'youtube') returning id", [a, v!.id]);
    await svc("insert into post_stats(post_id, user_id, checkpoint, metrics) values ($1,$2,'24h','{}')", [p!.id, a]);
    await svc("insert into game_post_settings(game_id, user_id) values ($1,$2)", [g, a]);
    await svc("insert into lessons(game_id, user_id, text, confidence) values ($1,$2,'x',0.5)", [g, a]);
    await svc("insert into subscriptions(user_id, paddle_subscription_id) values ($1,'s')", [a]);
    await svc("insert into devices(user_id, name, install_id_hash, token_hash) values ($1,'pc','i','t')", [a]);
    await svc("insert into social_accounts(user_id, platform, platform_user_id) values ($1,'youtube','p')", [a]);
    await svc("select grant_credits($1, 1, 'pack', 'r', null)", [a]);
    await svc("insert into taste_notes(user_id, text) values ($1,'t')", [a]);
    const readable = (await db.query<{ t: string }>("select c.relname t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and has_any_column_privilege('authenticated', c.oid, 'SELECT')")).rows;
    for (const { t } of readable) {
      expect((await asUser(db, a, `select count(*)::int n from ${t}`))[0]!.n, t).toBeGreaterThan(0);
      const mine = t === "profiles" ? 1 : 0; // b's own row
      expect((await asUser(db, b, `select count(*)::int n from ${t}`))[0]!.n, t).toBe(mine);
    }
  });
});

describe("rate_hit", () => {
  const hit = async (k: string, n = 1, max = 3, w = 60) => (await svc("select rate_hit($1,$2,$3,$4) s", [k, n, max, w]))[0]!.s as number;
  it("counts per key, refuses over the limit, opens again after the window", async () => {
    expect([await hit("a"), await hit("a"), await hit("a")]).toEqual([0, 0, 0]);
    expect(await hit("a")).toBeGreaterThan(0);
    expect(await hit("b")).toBe(0);
    await svc("update rate_hits set resets_at = now() - interval '1 second' where key = 'a'");
    expect(await hit("a")).toBe(0);
  });
  it("weights: a refused big one does not use up the rest", async () => {
    expect(await hit("w", 2)).toBe(0);
    expect(await hit("w", 2)).toBeGreaterThan(0);
    expect(await hit("w", 1)).toBe(0);
  });
});

describe("ai_hold", () => {
  let u: string, v: string;
  const setup = async (paid: boolean) => {
    u = await newUser(db, `${Math.random()}@x.com`);
    v = (await svc("insert into videos(user_id, game_id, type) values ($1,$2,'progression') returning id", [u, await newGame(db, u)]))[0]!.id;
    await svc("select grant_credits($1, 1, $2, gen_random_uuid()::text, null)", [u, paid ? "pack" : "trial"]);
  };
  const hold = (day = 1000) => svc("select * from ai_hold($1,$2,0.4,0.6,'{\"free\":2,\"none\":40}',$3)", [u, v, day]);
  it("calls at the same time share one budget", async () => {
    await setup(true);
    const [a] = await hold();
    expect(Number(a!.left_usd)).toBe(0.6);
    expect(Number((await hold())[0]!.left_usd)).toBeCloseTo(0.2);
    expect(await hold()).toEqual([]);
    await svc("delete from ai_usage where id = $1", [a!.hold_id]);
    expect(await hold()).toHaveLength(1);
  });
  it("someone who never paid stops at the small monthly cap, across videos", async () => {
    await setup(false);
    await svc("insert into ai_usage(user_id, provider, model, cost_usd) values ($1,'x','x',2)", [u]);
    expect(await hold()).toEqual([]);
    await svc("select grant_credits($1, 1, 'plan', 'p1', null)", [u]);
    expect(await hold()).toHaveLength(1);
  });
  it("nothing for blocked or deleted accounts, or once the day's total is spent", async () => {
    await setup(true);
    expect(await hold(0.01)).toEqual([]);
    for (const c of ["blocked_at", "deleted_at"]) {
      await svc(`update profiles set ${c} = now() where id = $1`, [u]);
      expect(await hold(), c).toEqual([]);
      await svc(`update profiles set ${c} = null where id = $1`, [u]);
    }
    expect(await hold()).toHaveLength(1);
  });
});
