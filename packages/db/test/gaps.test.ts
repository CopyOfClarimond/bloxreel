import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asAnon, asService, asUser, makeDb, newGame, newUser } from "./setup";

let db: PGlite;
beforeAll(async () => {
  db = await makeDb();
});

describe("gaps migration", () => {
  it("profiles.deleted_at and device_codes.denied_at exist and are writable", async () => {
    const u = await newUser(db, "a@x.com");
    await asService(db, "update profiles set deleted_at = now() where id = $1", [u]);
    const p = await asService(db, "select deleted_at from profiles where id = $1", [u]);
    expect(p[0].deleted_at).not.toBeNull();
    await asService(
      db,
      "insert into device_codes(device_code_hash, user_code, install_id_hash, device_name, expires_at, denied_at) values ('h','ABCD-EFGH','i','pc', now() + interval '1 min', now())",
    );
    const c = await asService(db, "select denied_at from device_codes where user_code = 'ABCD-EFGH'");
    expect(c[0].denied_at).not.toBeNull();
  });

  it("post status needs_reconnect is allowed, junk is not", async () => {
    const u = await newUser(db, "b@x.com");
    const g = await newGame(db, u);
    const v = (await asService(db, "insert into videos(user_id, game_id, type) values ($1,$2,'progression') returning id", [u, g]))[0].id;
    await asService(db, "insert into posts(user_id, video_id, platform, status) values ($1,$2,'tiktok','needs_reconnect')", [u, v]);
    await expect(
      asService(db, "insert into posts(user_id, video_id, platform, status) values ($1,$2,'youtube','bogus')", [u, v]),
    ).rejects.toThrow();
  });

  it("app_settings: kill_switch seeded, service role writes, users and anon cannot read", async () => {
    const s = await asService(db, "select value from app_settings where key = 'kill_switch'");
    expect(s[0].value).toBe("none");
    await asService(db, "update app_settings set value = 'batches', reason = 'test' where key = 'kill_switch'");
    const u = await newUser(db, "c@x.com");
    await expect(asUser(db, u, "select * from app_settings")).rejects.toThrow(/permission denied/);
    await expect(asAnon(db, "select * from app_settings")).rejects.toThrow(/permission denied/);
  });

  it("add_upload_strike counts up atomically and only service role may call it", async () => {
    const u = await newUser(db, "d@x.com");
    expect((await asService(db, "select add_upload_strike($1) as n", [u]))[0].n).toBe(1);
    expect((await asService(db, "select add_upload_strike($1) as n", [u]))[0].n).toBe(2);
    await expect(asUser(db, u, "select add_upload_strike($1)", [u])).rejects.toThrow(/permission denied/);
  });
});
