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

/** What a real Supabase project does: everything new in public is handed to the API roles unless a migration takes it away. */
export const SUPABASE_DEFAULTS = `
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`;

/** Applies the migrations whose file name passes the filter, in order. */
export async function migrate(db: PGlite, only: (file: string) => boolean = () => true): Promise<void> {
  const dir = join(import.meta.dirname, "../../../supabase/migrations");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql") && only(f)).sort()) {
    await db.exec(readFileSync(join(dir, f), "utf8"));
  }
}

export async function makeDb(extraShim = "", only?: (file: string) => boolean): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SHIM + extraShim);
  await migrate(db, only);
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
