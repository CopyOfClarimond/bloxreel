import { describe, expect, it } from "vitest";
import { makeDb, newUser } from "./setup";

describe("kill switch at sign-up", () => {
  it("'signups' and 'all' refuse new users, existing ones still update", async () => {
    const db = await makeDb();
    const set = (v: string) => db.query("update app_settings set value = $1 where key = 'kill_switch'", [v]);
    const id = await newUser(db, "a@x.com"); // 'none'
    for (const v of ["signups", "all"]) {
      await set(v);
      await expect(newUser(db, `${v}@x.com`)).rejects.toThrow("signups_paused");
      await db.query("update auth.users set email = 'b@x.com' where id = $1", [id]);
    }
  });
});
