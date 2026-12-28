import { beforeEach, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asService, asUser, makeDb, newGame, newUser } from "./setup";

let db: PGlite;
let u: string;
let g: string;
const svc = (sql: string, p: unknown[] = []) => asService(db, sql, p);
const NOW = "2026-12-16T12:00:00Z";
const ago = (d: number) => new Date(Date.parse(NOW) - d * 86_400_000).toISOString();
const posted = async (daysAgo: number, checkpoint = "72h", platform = "tiktok", video?: string) => {
  const v = video ?? (await svc("insert into videos(user_id, game_id, type, status) values ($1,$2,'progression','posted') returning id", [u, g]))[0].id;
  const p = (await svc("insert into posts(user_id, video_id, platform, status, slot_at) values ($1,$2,$3,'published',$4) returning id", [u, v, platform, ago(daysAgo)]))[0].id;
  await svc("insert into post_stats(post_id, user_id, checkpoint, metrics) values ($1,$2,$3,'{}')", [p, u, checkpoint]);
  return { v, p };
};
const due = async (now = NOW) => (await svc("select * from games_to_study($1, 10)", [now])).length;
const save = (prev: string | null, lessons: object[] = [], retire: string[] = [], drops: object[] = [], at = NOW) =>
  svc("select save_study($1,$2,$3,$4,$5,$6) as ok", [g, prev, at, JSON.stringify(lessons), retire, JSON.stringify(drops)]).then((r) => r[0].ok);

beforeEach(async () => {
  db = await makeDb();
  u = await newUser(db, "u@x.com");
  g = await newGame(db, u);
});

it("a game is due after 3 new videos with 72 h stats, then weekly until the numbers are final", async () => {
  const { v } = await posted(4);
  await posted(4, "72h", "youtube", v); // same video: still one
  await posted(5);
  await posted(2.5); // not 72 h old yet
  await posted(4, "24h");
  expect(await due()).toBe(0);
  await posted(6);
  expect(await due()).toBe(1);
  await svc("update profiles set deleted_at = now() where id = $1", [u]);
  expect(await due()).toBe(0);
  await svc("update profiles set deleted_at = null where id = $1", [u]);
  expect(await save(null)).toBe(true);
  expect(await due()).toBe(0);
  expect(await due(ago(-7.1))).toBe(1);
  expect(await save(NOW, [], [], [], ago(-7.1))).toBe(true);
  expect(await due(ago(-14.2))).toBe(1); // the newest post was under 10 days old last time
  expect(await save(ago(-7.1), [], [], [], ago(-14.2))).toBe(true);
  expect(await due(ago(-30))).toBe(0);
});

it("only games on a plan that learns are studied, and the others do not fill the queue", async () => {
  for (const d of [4, 5, 6]) await posted(d);
  const learn = async () => (await svc("select * from games_to_learn($1, 1, $2)", [NOW, ["pro", "studio"]])).length;
  expect(await learn()).toBe(0); // no plan
  await svc("insert into subscriptions(user_id, paddle_subscription_id, plan, status, current_period_start) values ($1,'s','cheap','active',now())", [u]);
  expect(await learn()).toBe(0);
  await svc("update subscriptions set plan = 'pro' where user_id = $1", [u]);
  expect(await learn()).toBe(1);
  await svc("update subscriptions set status = 'paused' where user_id = $1", [u]);
  expect(await learn()).toBe(0);
  await expect(asUser(db, u, "select * from games_to_learn(now(), 1, '{pro}')")).rejects.toThrow(/permission/);
});

it("saves once, updates in place, retires, and never touches another game", async () => {
  const { p } = await posted(4);
  const l = (o: object) => ({ id: null, text: "a", evidence: [{ videoId: "v" }], confidence: 0.4, about: "story", source: "stats", ...o });
  expect(await save(null, [l({}), l({ text: "b", about: "music" })], [], [{ id: p, drops: [{ fromS: 6 }] }])).toBe(true);
  expect(await save(null, [l({})])).toBe(false);
  const [a, b] = await svc("select id from lessons order by text");
  expect(await save(NOW, [l({ id: a.id, text: "a2" })], [b.id], [], ago(-1))).toBe(true);
  expect(await svc("select text from lessons where retired_at is null")).toEqual([{ text: "a2" }]);
  expect((await asUser(db, u, "select drops from posts"))[0].drops).toEqual([{ fromS: 6 }]);
  const other = await newGame(db, u, 2);
  await svc("select save_study($1,null,$2,$3,$4,$5)", [other, NOW, JSON.stringify([l({ id: a.id, text: "stolen" })]), [a.id], JSON.stringify([{ id: p, drops: [] }])]);
  expect(await svc("select text from lessons where retired_at is null")).toEqual([{ text: "a2" }]);
  expect((await svc("select drops from posts"))[0].drops).toEqual([{ fromS: 6 }]);
  await expect(asUser(db, u, "select * from games_to_study(now(), 1)")).rejects.toThrow(/permission/);
});

it("keeps what the first shot showed after its moment is deleted", async () => {
  const v = (await svc("insert into videos(user_id, game_id, type) values ($1,$2,'progression') returning id", [u, g]))[0].id;
  const m = (await svc("insert into moments(video_id, user_id, clip_key, start_s, end_s, signals) values ($1,$2,'k',0,5,'[\"fail\"]') returning id", [v, u]))[0].id;
  await svc("update videos set recipe = $2 where id = $1", [v, { shots: [{ clipId: m }] }]);
  await svc("delete from moments");
  expect((await svc("select opening_signals from videos where id = $1", [v]))[0].opening_signals).toEqual(["fail"]);
});
it("a lesson keeps the owner's use more / use less through a new study, and takes nothing else", async () => {
  const l = { id: null, text: "a", evidence: [], confidence: 0.4, about: "story", source: "stats" };
  await save(null, [l]);
  const [row] = await svc("select id, weight from lessons where game_id = $1", [g]);
  expect(row.weight).toBe(0);
  await svc("update lessons set weight = 1 where id = $1", [row.id]);
  await save(NOW, [{ ...l, id: row.id, text: "b" }], [], [], ago(-7));
  expect((await svc("select text, weight from lessons where id = $1", [row.id]))[0]).toEqual({ text: "b", weight: 1 });
  await expect(svc("update lessons set weight = 2 where id = $1", [row.id])).rejects.toThrow();
  await expect(asUser(db, u, "update lessons set weight = -1 where id = $1", [row.id])).rejects.toThrow();
});
