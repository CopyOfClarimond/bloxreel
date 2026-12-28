import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asService, asUser, makeDb, newGame, newUser } from "./setup";

const REVISIONS = JSON.stringify({ cheap: 1, pro: 3, studio: 5 });
let db: PGlite;
let u: string;
let g: string;
const svc = (sql: string, p: unknown[] = []) => asService(db, sql, p);
const row = async (id: string) => (await svc("select * from videos where id = $1", [id]))[0];
const left = async (user = u) => (await svc("select coalesce(sum(remaining),0)::int as n from credit_balance($1)", [user]))[0].n as number;
const revise = async (parent: string, text = "bigger captions", user = u) =>
  (await svc("select * from start_revision($1,$2,$3,$4,$5)", [user, parent, text, { tweaks: {}, wishes: [text] }, REVISIONS]))[0] as { video_id: string; moment_map: Record<string, string> };
const ready = (id: string, status = "ready") => svc("update videos set status = $2, recipe = '{}' where id = $1", [id, status]);
const clip = async (video: string, key = `k/${video}`) =>
  (await svc("insert into moments(video_id, user_id, clip_key, start_s, end_s, note) values ($1,$2,$3,0,5,'n') returning id", [video, u, key]))[0].id as string;
const paid = async (status = "ready") => {
  const id = (await svc("insert into videos(user_id, game_id, type, status, recipe) values ($1,$2,'progression',$3,'{}') returning id", [u, g, status]))[0].id as string;
  await clip(id);
  return id;
};
const free = async () => {
  const id = (await svc("insert into videos(user_id, game_id, type, is_trial) values ($1,$2,'progression',true) returning id", [u, g]))[0].id as string;
  await svc("select reserve_video($1,$2,true)", [u, id]);
  await ready(id);
  await clip(id);
  return id;
};
const subscribe = (plan: string) =>
  svc("insert into subscriptions(user_id, paddle_subscription_id, plan, status, billing_interval, current_period_start, current_period_end) values ($1,'sub',$2,'active','month',now() - interval '1 day', now() + interval '20 days')", [u, plan]);

beforeEach(async () => {
  db = await makeDb();
  u = await newUser(db, "u@x.com");
  g = await newGame(db, u);
  await svc("select grant_credits($1, 3, 'trial', 'trial:' || $1::uuid, null)", [u]);
});

describe("start_revision, free", () => {
  it("makes 1 -> 2 -> 3 and then stops", async () => {
    const one = await free();
    const two = await revise(one);
    expect(await row(two.video_id)).toMatchObject({ parent_id: one, status: "validating", is_trial: true, recipe: null, game_id: g });
    expect(await left()).toBe(1);
    await ready(two.video_id);
    const three = await revise(two.video_id);
    await ready(three.video_id);
    await expect(revise(three.video_id)).rejects.toThrow(/no_credits/);
    expect(await left()).toBe(0);
  });

  it("copies the clips with new ids and maps every earlier id", async () => {
    const one = await free();
    const first = (await svc("select id from moments where video_id = $1", [one]))[0].id as string;
    const two = await revise(one);
    const second = two.moment_map[first]!;
    expect(await svc("select clip_key, note from moments where id = $1", [second])).toEqual([{ clip_key: `k/${one}`, note: "n" }]);
    await ready(two.video_id);
    const three = await revise(two.video_id);
    expect(three.moment_map[first]).toBe(three.moment_map[second]);
    expect((await svc("select video_id from moments where id = $1", [three.moment_map[first]]))[0].video_id).toBe(three.video_id);
  });

  it("two calls make one version", async () => {
    const one = await free();
    const r = await Promise.allSettled([revise(one), revise(one)]);
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason.message).toMatch(/already_revised/);
    expect(await left()).toBe(1);
  });

  it("refuses what it must", async () => {
    const one = await free();
    const other = await newUser(db, "o@x.com");
    await expect(revise(one, "x", other)).rejects.toThrow(/not_found/);
    await svc("update videos set status = 'validating' where id = $1", [one]);
    await expect(revise(one)).rejects.toThrow(/not_ready/);
    await ready(one);
    await svc("delete from moments where video_id = $1", [one]);
    await expect(revise(one)).rejects.toThrow(/clips_gone/);
    await clip(one);
    await svc("update profiles set blocked_at = now() where id = $1", [u]);
    await expect(revise(one)).rejects.toThrow(/blocked/);
    expect(await left()).toBe(2);
  });

  it("a failed version gives the credit back, forgets its wish and frees the place", async () => {
    const one = await free();
    const two = await revise(one, "show the shop");
    expect((await svc("select close_video($1,'{validating}','failed','x',null) as r", [two.video_id]))[0].r).toBe("ok");
    expect(await left()).toBe(2);
    expect(await svc("select id from taste_notes where user_id = $1 and retired_at is null", [u])).toEqual([]);
    await expect(revise(one, "show the shop")).resolves.toHaveProperty("video_id");
  });
});

describe("start_revision, paid", () => {
  it("needs a plan", async () => {
    await expect(revise(await paid())).rejects.toThrow(/no_revisions/);
  });

  it.each([["cheap", 1], ["pro", 3], ["studio", 5]])("%s: %i versions of one video, no credit", async (plan, n) => {
    await subscribe(plan as string);
    let id = await paid("awaiting_approval");
    for (let i = 0; i < (n as number); i++) {
      id = (await revise(id)).video_id;
      await ready(id, "awaiting_approval");
    }
    await expect(revise(id)).rejects.toThrow(/no_revisions/);
    expect(await left()).toBe(3);
    expect((await svc("select count(*)::int as n from credit_ledger where delta < 0"))[0].n).toBe(0);
  });

  it("not once it is approved or posted", async () => {
    await subscribe("pro");
    for (const s of ["approved", "posted", "rejected"]) await expect(revise(await paid(s))).rejects.toThrow(/not_ready/);
  });

  it("a failed version counts neither for the chain nor for the refund limit", async () => {
    await subscribe("cheap");
    const one = await paid();
    const two = await revise(one);
    await svc("update videos set recipe = '{}' where id = $1", [two.video_id]);
    expect((await svc("select close_video($1,'{validating}','failed','x',5) as r", [two.video_id]))[0].r).toBe("ok");
    expect((await svc("select count(*)::int as n from audit_log where action like 'refund%'"))[0].n).toBe(0);
    await expect(revise(one)).resolves.toHaveProperty("video_id");
  });

  it("the new version takes the place of the one still waiting", async () => {
    await subscribe("cheap");
    const one = await paid("awaiting_approval");
    await svc("insert into posts(user_id, video_id, platform) values ($1,$2,'youtube')", [u, one]);
    const two = (await revise(one)).video_id;
    expect((await svc("select finish_revision($1) as r", [two]))[0].r).toBe(false);
    await ready(two);
    expect((await svc("select finish_revision($1) as r", [two]))[0].r).toBe(true);
    expect((await row(one)).status).toBe("rejected");
    expect((await svc("select status from posts where video_id = $1", [one]))[0].status).toBe("cancelled");
  });
});

describe("free filming waits for the changes", () => {
  const row0 = async () => (await svc("insert into videos(user_id, game_id, type) values ($1,$2,'progression') returning id", [u, g]))[0].id as string;
  const film = async (id?: string) => {
    const v = id ?? (await row0());
    await svc("select reserve_video($1,$2,true)", [u, v]);
    await svc("update videos set is_trial = true where id = $1", [v]);
    return v;
  };
  it("a filming that died is given back and the next one starts, also with the last free video", async () => {
    await svc("delete from credit_ledger");
    await svc("select grant_credits($1, 1, 'trial', 'one:' || $1::uuid, null)", [u]);
    const one = await film();
    const two = await film();
    expect((await row(one)).status).toBe("failed");
    expect((await row(two)).status).toBe("reserved");
    expect(await left()).toBe(0);
  });
  it("waits for one that is uploading or rendering", async () => {
    const one = await film();
    for (const s of ["uploading", "validating"]) {
      await svc("update videos set status = $2 where id = $1", [one, s]);
      await expect(film()).rejects.toThrow(/still_making/);
    }
    expect(await left()).toBe(2);
  });
  it("refuses while the free video can be changed, and not once it is unlocked", async () => {
    const one = await free();
    await expect(film()).rejects.toThrow(/revise_first/);
    for (const s of ["awaiting_approval", "approved", "posted"]) {
      await svc("update videos set status = $2 where id = $1", [one, s]);
      const next = await film();
      await svc("select close_video($1,'{reserved}','failed','x',null)", [next]);
    }
  });
  it("allows it again once the clips are gone", async () => {
    const one = await free();
    await expect(film()).rejects.toThrow(/revise_first/);
    await svc("delete from moments where video_id = $1", [one]);
    await expect(film()).resolves.toBeTruthy();
  });
});

describe("unlocking the free versions", () => {
  const settle = async (id: string) => (await svc("select settle_versions($1) as r", [id]))[0].r as boolean;
  it("only the newest goes on, the older ones are put away", async () => {
    const one = await free();
    const two = (await revise(one)).video_id;
    expect(await settle(one)).toBe(false); // the new one is still being made
    expect((await row(one)).status).toBe("ready");
    await ready(two);
    expect(await settle(two)).toBe(true);
    expect((await row(one)).status).toBe("rejected");
    expect((await row(two)).status).toBe("ready");
  });
  it("an older one asked first puts itself away", async () => {
    const one = await free();
    const two = (await revise(one)).video_id;
    await ready(two);
    expect(await settle(one)).toBe(false);
    expect((await row(one)).status).toBe("rejected");
    expect(await settle(two)).toBe(true);
  });
});

describe("a video with a new version on the way", () => {
  const approve = (id: string) => svc("select approve_videos($1, jsonb_build_array(jsonb_build_object('videoId',$2::uuid,'slotAt',now()+interval '1 hour')), null)", [u, id]);
  const youtube = () => svc("insert into social_accounts(user_id, platform, platform_user_id, zernio_account_id, status) values ($1,'youtube','y','z','active')", [u]);
  it("is not approved, and not posted now", async () => {
    await subscribe("pro");
    await youtube();
    const one = await paid("awaiting_approval");
    await approve(one);
    await svc("update videos set status = 'awaiting_approval' where id = $1", [one]);
    await revise(one);
    await expect(approve(one)).rejects.toThrow(/new_version/);
    await expect(svc("select set_slots($1, jsonb_build_array(jsonb_build_object('videoId',$2::uuid,'slotAt',now())), true)", [u, one])).rejects.toThrow(/new_version/);
  });
  it("approved meanwhile and not out: the new one takes its place; already out: it stays", async () => {
    await subscribe("pro");
    await youtube();
    for (const out of [false, true]) {
      const one = await paid("awaiting_approval");
      const two = (await revise(one)).video_id;
      await svc("update videos set status = 'approved' where id = $1", [one]);
      await svc("insert into posts(user_id, video_id, platform, status, slot_at) values ($1,$2,'youtube',$3,now())", [u, one, out ? "published" : "scheduled"]);
      await ready(two);
      expect((await svc("select finish_revision($1) as r", [two]))[0].r).toBe(!out);
      expect((await row(one)).status).toBe(out ? "approved" : "rejected");
      expect((await svc("select status from posts where video_id = $1", [one]))[0].status).toBe(out ? "published" : "cancelled");
    }
  });
});

describe("another account set", () => {
  it("scheduled posts move to it; without an account there they wait as drafts", async () => {
    const acct = async (platform: string, set: number) =>
      (await svc("insert into social_accounts(user_id, platform, platform_user_id, zernio_account_id, status, set_no) values ($1,$2,$3,$3,'active',$4) returning id", [u, platform, platform + set, set]))[0].id as string;
    await acct("youtube", 1);
    const yt2 = await acct("youtube", 2);
    const tt1 = await acct("tiktok", 1);
    await svc("insert into game_post_settings(game_id, user_id, social_set) values ($1,$2,2)", [g, u]);
    const a = await paid("approved");
    const b = await paid("approved");
    const post = (v: string, platform: string, account: string) =>
      svc("insert into posts(user_id, video_id, platform, social_account_id, status, slot_at) values ($1,$2,$3,$4,'scheduled',now())", [u, v, platform, account]);
    await post(a, "youtube", tt1);
    await post(b, "tiktok", tt1);
    expect((await svc("select move_game_posts($1,$2) as n", [u, g]))[0].n).toBe(1);
    expect((await svc("select social_account_id, status from posts where video_id = $1", [a]))[0]).toEqual({ social_account_id: yt2, status: "scheduled" });
    expect((await svc("select social_account_id, status, slot_at from posts where video_id = $1", [b]))[0]).toEqual({ social_account_id: null, status: "draft", slot_at: null });
    expect((await row(b)).status).toBe("awaiting_approval");
    expect((await row(a)).status).toBe("approved");
  });
});

describe("old YouTube numbers", () => {
  it("go after 30 days; the lesson keeps its text without the post ids", async () => {
    const v = await paid("posted");
    const post = async (platform: string) => (await svc("insert into posts(user_id, video_id, platform, status, drops) values ($1,$2,$3,'published','[]') returning id", [u, v, platform]))[0].id as string;
    const yt = await post("youtube");
    const tt = await post("tiktok");
    for (const id of [yt, tt]) await svc("insert into post_stats(post_id, user_id, checkpoint, metrics, fetched_at) values ($1,$2,'7d','{}',now() - interval '31 days')", [id, u]);
    await svc("insert into lessons(game_id, user_id, text, evidence, confidence) values ($1,$2,'Show the pet first',$3,0.5)", [g, u, JSON.stringify([{ videoId: v, postIds: [yt, tt] }])]);
    expect((await svc("select forget_old_youtube_stats(now() - interval '30 days') as n"))[0].n).toBe(1);
    expect((await svc("select post_id from post_stats")).map((r) => r.post_id)).toEqual([tt]);
    expect((await svc("select drops from posts where id = $1", [yt]))[0].drops).toBeNull();
    expect((await svc("select text, evidence from lessons"))[0]).toEqual({ text: "Show the pet first", evidence: [{ videoId: v, postIds: [tt] }] });
  });
});

describe("shared clips and notes", () => {
  const old = async () => (await svc("select video_id from old_raw_clips(now() - interval '7 days')")).map((r) => r.video_id);
  it("keeps a clip while a newer version uses it", async () => {
    const one = await free();
    const two = (await revise(one)).video_id;
    await svc("update videos set created_at = now() - interval '8 days' where id = $1", [one]);
    expect(await old()).toEqual([]);
    await svc("update videos set created_at = now() - interval '8 days' where id = $1", [two]);
    expect((await old()).sort()).toEqual([one, two].sort());
  });

  it("keeps 20 live notes; the owner reads only his own and writes nothing", async () => {
    for (let i = 0; i < 20; i++) await svc("insert into taste_notes(user_id, text, created_at) values ($1,'t', now() - interval '1 day')", [u]);
    await revise(await free());
    expect((await svc("select count(*)::int as n from taste_notes where retired_at is null"))[0].n).toBe(20);
    const other = await newUser(db, "o@x.com");
    expect(await asUser(db, other, "select * from taste_notes")).toEqual([]);
    await expect(asUser(db, u, "update taste_notes set text = 'x'")).rejects.toThrow(/permission/);
    await expect(asUser(db, u, "select * from ideas")).rejects.toThrow(/permission/);
    await expect(asUser(db, u, "select * from start_revision($1,$1,'a','{}','{}')", [u])).rejects.toThrow(/permission/);
  });
});

describe("bug sweep, round 2", () => {
  const film = async () => {
    const id = (await svc("insert into videos(user_id, game_id, type) values ($1,$2,'progression') returning id", [u, g]))[0].id as string;
    await svc("select reserve_video($1,$2,true)", [u, id]);
    return id;
  };
  it("asks to change the free video only while a free try is left", async () => {
    const two = (await revise(await free())).video_id;
    await ready(two);
    await ready((await revise(two)).video_id); // all three free tries are used
    await expect(film()).rejects.toThrow(/no_credits/);
  });
  it("an upload that went quiet for 20 minutes is closed when filming starts again", async () => {
    const one = await free();
    await svc("update videos set status = 'uploading', recipe = null, updated_at = now() - interval '5 minutes' where id = $1", [one]);
    await expect(film()).rejects.toThrow(/still_making/);
    await svc("update videos set updated_at = now() - interval '21 minutes' where id = $1", [one]);
    await film();
    expect((await row(one)).status).toBe("failed");
  });
  it("a stats lesson goes with the last post id behind it", async () => {
    const v = await paid("posted");
    const post = (await svc("insert into posts(user_id, video_id, platform, status) values ($1,$2,'youtube','published') returning id", [u, v]))[0].id as string;
    await svc("insert into post_stats(post_id, user_id, checkpoint, metrics, fetched_at) values ($1,$2,'7d','{}',now() - interval '31 days')", [post, u]);
    await svc("insert into lessons(game_id, user_id, text, evidence, confidence, source) values ($1,$2,'Evenings work',$3,0.5,'stats')", [g, u, JSON.stringify([{ videoId: v, postIds: [post] }])]);
    await svc("select forget_old_youtube_stats(now() - interval '30 days')");
    expect(await svc("select id from lessons")).toEqual([]);
  });
  it("a post hidden by an account set switch comes back when switching back", async () => {
    const v = await paid("approved");
    await svc("insert into game_post_settings(game_id, user_id, social_set, platforms) values ($1,$2,1,'{youtube,tiktok}') on conflict (game_id) do update set social_set = 1, platforms = excluded.platforms", [g, u]);
    const account = async (platform: string, set: number) => (await svc("insert into social_accounts(user_id, platform, platform_user_id, set_no) values ($1,$2,$3,$4) returning id", [u, platform, platform + set, set]))[0].id as string;
    const yt1 = await account("youtube", 1), tt1 = await account("tiktok", 1);
    await account("youtube", 2);
    for (const [p, a] of [["youtube", yt1], ["tiktok", tt1]]) await svc("insert into posts(user_id, video_id, platform, social_account_id, status, slot_at) values ($1,$2,$3,$4,'scheduled',now() + interval '1 day')", [u, v, p, a]);
    const to = async (set: number) => {
      await svc("update game_post_settings set social_set = $2 where game_id = $1", [g, set]);
      return (await svc("select move_game_posts($1,$2) as n", [u, g]))[0].n as number;
    };
    expect(await to(2)).toBe(1);
    expect(await to(2)).toBe(0);
    await to(1);
    expect((await svc("select social_account_id, status from posts where video_id = $1 and platform = 'tiktok'", [v]))[0]).toEqual({ social_account_id: tt1, status: "scheduled" });
  });
});
