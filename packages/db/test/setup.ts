import { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SHIM = `
create schema auth;
create table auth.users(id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated;
`;

export async function makeDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SHIM);
  const dir = join(import.meta.dirname, "../../../supabase/migrations");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(join(dir, f), "utf8"));
  }
  return db;
}

export type Rows = Record<string, any>[];

export async function asUser(db: PGlite, userId: string, sql: string, params: unknown[] = []): Promise<Rows> {
  return db.transaction(async (tx) => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    return (await tx.query(sql, params)).rows as Rows;
  });
}

export async function asAnon(db: PGlite, sql: string, params: unknown[] = []): Promise<Rows> {
  return db.transaction(async (tx) => {
    await tx.exec("set local role anon");
    return (await tx.query(sql, params)).rows as Rows;
  });
}

export async function asService(db: PGlite, sql: string, params: unknown[] = []): Promise<Rows> {
  return db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    return (await tx.query(sql, params)).rows as Rows;
  });
}

export async function newUser(db: PGlite, email: string): Promise<string> {
  const r = await db.query<{ id: string }>(
    "insert into auth.users(id, email) values (gen_random_uuid(), $1) returning id",
    [email],
  );
  return r.rows[0].id;
}

// Seeds a game via service role; returns its id.
export async function newGame(db: PGlite, userId: string, universe = 1): Promise<string> {
  const r = await asService(
    db,
    "insert into games(user_id, universe_id, name, ownership_confirmed_at) values ($1,$2,'g',now()) returning id",
    [userId, universe],
  );
  return r[0].id;
}
