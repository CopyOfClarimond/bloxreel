import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asService, asUser, makeDb, newGame, newUser } from "./setup";

let db: PGlite;
let u: string;
let g: string;
const svc = (sql: string, p: unknown[] = []) => asService(db, sql, p);
const video = async (status: string, extra: { recipe?: object; trial?: boolean } = {}) =>
  (await svc("insert into videos(user_id, game_id, type, status, recipe, is_trial) values ($1,$2,'progression',$3,$4,$5) returning id", [u, g, status, extra.recipe ?? null, extra.trial ?? false]))[0].id as string;
const draft = (v: string, platform: string) => svc("insert into posts(user_id, video_id, platform, title, caption, hashtags) values ($1,$2,$3,'T','C','{roblox}')", [u, v, platform]);
const account = async (platform: string, status = "active") =>
  (await svc("insert into social_accounts(user_id, platform, platform_user_id, zernio_account_id, status) values ($1,$2,$3,$3,$4) returning id", [u, platform, `${platform}-${u}`, status]))[0].id as string;
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const approve = (items: { videoId: string; slotAt: string }[], tiktok: object | null = null) => svc("select approve_videos($1,$2,$3)", [u, JSON.stringify(items), tiktok]);
const posts = (v: string) => svc("select platform, status, social_account_id, title, caption, hashtags, platform_opts from posts where video_id = $1 order by platform", [v]);
const status = async (v: string) => (await svc("select status from videos where id = $1", [v]))[0].status as string;
const left = async () => ((await svc("select coalesce(sum(remaining),0)::int as n from credit_balance($1)", [u]))[0].n as number);

beforeEach(async () => {
  db = await makeDb();
  u = await newUser(db, "u@x.com");
  g = await newGame(db, u);
});

describe("approve_videos", () => {
  it("schedules connected platforms, fills in a platform added later, and is safe to re-run", async () => {
    await account("youtube");
    await account("instagram");
    const v = await video("awaiting_approval", { recipe: { hookText: "Hi" } });
    await draft(v, "youtube");
    const items = [{ videoId: v, slotAt: inHours(5) }];
    await approve(items);
    expect(await posts(v)).toMatchObject([
      { platform: "instagram", status: "scheduled", caption: "C", hashtags: ["roblox"] },
      { platform: "youtube", status: "scheduled", title: "T" },
    ]);
    expect(await status(v)).toBe("approved");
    await approve(items);
    expect(await posts(v)).toHaveLength(2);
  });

  it("rolls everything back when one item fails", async () => {
    await account("youtube");
    const a = await video("awaiting_approval");
    const b = await video("posted");
    await expect(approve([{ videoId: a, slotAt: inHours(1) }, { videoId: b, slotAt: inHours(2) }])).rejects.toThrow(/not_waiting/);
    expect(await status(a)).toBe("awaiting_approval");
  });

  it("refuses without an account, without TikTok privacy, and on a taken slot", async () => {
    const a = await video("awaiting_approval");
    const b = await video("awaiting_approval");
    const at = inHours(3);
    await account("youtube", "needs_reconnect");
    await expect(approve([{ videoId: a, slotAt: at }])).rejects.toThrow(/no_accounts/);
    await account("tiktok");
    await expect(approve([{ videoId: a, slotAt: at }])).rejects.toThrow(/tiktok_privacy/);
    await expect(approve([{ videoId: a, slotAt: at }], { privacy: "SELF_ONLY" })).rejects.toThrow(/tiktok_privacy/);
    await svc("insert into game_post_settings(game_id, user_id, tiktok) values ($1,$2,$3)", [g, u, { privacy: "PUBLIC_TO_EVERYONE" }]);
    await approve([{ videoId: a, slotAt: at }]); // the saved option is used
    expect((await posts(a))[0].platform_opts).toEqual({ privacy: "PUBLIC_TO_EVERYONE" });
    await expect(approve([{ videoId: b, slotAt: at }])).rejects.toThrow(/slot_taken/);
  });

  it("another user's video is refused and users cannot call it", async () => {
    const v = await video("awaiting_approval");
    const other = await newUser(db, "o@x.com");
    await expect(svc("select approve_videos($1,$2,null)", [other, JSON.stringify([{ videoId: v, slotAt: inHours(1) }])])).rejects.toThrow(/not_waiting/);
    await expect(asUser(db, u, "select approve_videos($1,'[]',null)", [u])).rejects.toThrow(/permission denied/);
  });
});

describe("unschedule_video + set_slots", () => {
  const scheduled = async () => {
    await account("youtube");
    const v = await video("awaiting_approval");
    await approve([{ videoId: v, slotAt: inHours(5) }]);
    return v;
  };
  it("unschedule puts the video back, but not while it is being posted", async () => {
    const v = await scheduled();
    await svc("update posts set status = 'publishing' where video_id = $1", [v]);
    await expect(svc("select unschedule_video($1,$2)", [u, v])).rejects.toThrow(/posting_now/);
    expect(await status(v)).toBe("approved");
    await svc("update posts set status = 'scheduled' where video_id = $1", [v]);
    await svc("select unschedule_video($1,$2)", [u, v]);
    expect(await status(v)).toBe("awaiting_approval");
    expect((await posts(v))[0].status).toBe("draft");
  });
  it("post now revives a failed post; a plain move does not; a past slot becomes now; far future is refused", async () => {
    const v = await scheduled();
    const move = (at: string, retry: boolean) => svc("select set_slots($1,$2,$3)", [u, JSON.stringify([{ videoId: v, slotAt: at }]), retry]);
    await svc("update posts set status = 'failed', last_error = 'x', attempts = 3 where video_id = $1", [v]);
    await expect(move(inHours(1), false)).rejects.toThrow(/not_scheduled/);
    await move("2020-01-01T00:00:00Z", true);
    const [p] = await svc("select status, attempts, slot_at > now() - interval '1 min' as fresh from posts where video_id = $1", [v]);
    expect(p).toEqual({ status: "scheduled", attempts: 0, fresh: true });
    await expect(move(inHours(24 * 400), true)).rejects.toThrow(/bad_slot/);
  });
});

describe("close_video", () => {
  const reserved = async (recipe: object | null) => {
    const v = await video("uploading", recipe ? { recipe } : {});
    await svc("select reserve_video($1,$2,false)", [u, v]);
    return v;
  };
  const close = async (v: string, to: string, cap: number | null) =>
    (await svc("select close_video($1,'{uploading,failed}',$2,null,$3) as r", [v, to, cap]))[0].r as string;
  it("caps refunds after the recipe is out, audits them, and never caps the rest", async () => {
    await svc("select grant_credits($1,10,'pack','k',null)", [u]);
    const vs = [];
    for (let i = 0; i < 4; i++) vs.push(await reserved({ hookText: "x" }));
    const plain = await reserved(null);
    expect(await left()).toBe(5);
    expect([await close(vs[0]!, "refunded", 2), await close(vs[1]!, "refunded", 2), await close(vs[2]!, "refunded", 2)]).toEqual(["ok", "ok", "capped"]);
    expect(await left()).toBe(7);
    expect(await status(vs[2]!)).toBe("uploading");
    expect(await close(plain, "refunded", 2)).toBe("ok");
    expect(await close(vs[3]!, "failed", 2)).toBe("capped"); // the stuck sweep must not be a way around the cap
    expect(await status(vs[3]!)).toBe("failed");
    expect(await left()).toBe(8);
    expect(await close(vs[2]!, "failed", null)).toBe("ok"); // our fault: always refunded
    expect(await close(vs[0]!, "refunded", 2)).toBe("bad_status");
    const a = await svc("select action, count(*)::int as n from audit_log where user_id = $1 group by action order by action", [u]);
    expect(a).toEqual([{ action: "refund_after_recipe", n: 2 }, { action: "refund_refused", n: 2 }]);
  });
});

describe("remove_game", () => {
  it("refuses while posting, refunds unfinished videos, queues the files for deletion", async () => {
    await svc("select grant_credits($1,2,'pack','k',null)", [u]);
    const a = await video("uploading");
    await svc("select reserve_video($1,$2,false)", [u, a]);
    const b = await video("approved");
    await draft(b, "youtube");
    await svc("update posts set status = 'publishing' where video_id = $1", [b]);
    await expect(svc("select remove_game($1,$2)", [u, g])).rejects.toThrow(/posting_now/);
    await svc("update posts set status = 'scheduled' where video_id = $1", [b]);
    await svc("select remove_game($1,$2)", [u, g]);
    expect(await left()).toBe(2);
    expect(await svc("select id from posts")).toHaveLength(0);
    const t = (await svc("select prefix from storage_trash")).map((r) => r.prefix);
    expect(t).toHaveLength(4);
    expect(t).toContain(`u/${u}/${a}/`);
    expect(t).toContain(`u/${u}/v/${b}/`);
  });
});

describe("grant_yearly_credits", () => {
  const run = async () => (await svc("select grant_yearly_credits('{\"cheap\":30,\"pro\":40}') as n"))[0].n as number;
  const sub = (id: string, interval: string, started: string) =>
    svc(`insert into subscriptions(user_id, paddle_subscription_id, plan, billing_interval, status, current_period_start, current_period_end)
         values ($1,$2,'pro',$3,'active', now() - $4::interval, now() - $4::interval + interval '1 year')`, [u, id, interval, started]);
  it("grants the current month once, only to yearly plans without a grant this month", async () => {
    await sub("sub_m", "month", "70 days");
    expect(await run()).toBe(0);
    await sub("sub_y", "year", "70 days");
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    expect(await left()).toBe(40);
    const [r] = await svc("select expires_at < now() + interval '31 days' as ok from credit_ledger where ref like 'year:%'");
    expect(r.ok).toBe(true);
  });
  it("leaves month 1 to the payment webhook", async () => {
    await sub("sub_y", "year", "10 minutes");
    expect(await run()).toBe(0);
  });
});
