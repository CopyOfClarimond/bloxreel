/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";
import { inboxKey, plainVideoError, refundVideo, reserveVideo, watchKey } from "./videos";

type Rec = { table: string; op: string; arg?: unknown; filters: Record<string, unknown> };
// Tiny chainable fake: records writes, answers selects from `rows`.
function fake(o: { game?: boolean; video?: { id: string; status: string } | null; rpc?: Record<string, { data?: unknown; error?: { message: string } | null }>; freeTries?: number; planned?: number }) {
  const log: Rec[] = [];
  const rpcArgs: any[] = [];
  const db = {
    from(table: string) {
      const rec: Rec = { table, op: "select", filters: {} };
      const b: any = {
        select: () => b,
        insert: (arg: unknown) => { rec.op = "insert"; rec.arg = arg; log.push(rec); return Promise.resolve({ error: null }); },
        update: (arg: unknown) => { rec.op = "update"; rec.arg = arg; return b; },
        delete: () => { rec.op = "delete"; return b; },
        not: () => b,
        eq: (k: string, v: unknown) => { rec.filters[k] = v; return b; },
        maybeSingle: async () => ({ data: table === "games" ? (o.game === false ? null : { id: "g" }) : (o.video ?? null) }),
        then: (res: (v: unknown) => unknown) => { log.push(rec); return Promise.resolve({ error: null, count: table === "credit_ledger" ? o.freeTries ?? 0 : o.planned ?? 0 }).then(res); },
      };
      return b;
    },
    rpc: async (name: string, args: unknown) => { rpcArgs.push(args); return o.rpc?.[name] ?? { data: null, error: null }; },
  };
  return { db: db as never, log, rpcArgs };
}

describe("reserveVideo", () => {
  it("404 when the game is not the user's, nothing written", async () => {
    const { db, log } = fake({ game: false });
    expect(await reserveVideo(db, "u", "g")).toEqual({ ok: false, status: 404, reason: "no_game" });
    expect(log).toHaveLength(0);
  });
  it("402 and the unpaid row is deleted when no credits", async () => {
    const { db, log } = fake({ rpc: { reserve_video: { error: { message: "no_credits" } } } });
    expect(await reserveVideo(db, "u", "g")).toEqual({ ok: false, status: 402, reason: "no_videos_left" });
    expect(log.some((r) => r.op === "delete" && r.table === "videos")).toBe(true);
  });
  it("403 when blocked", async () => {
    const { db } = fake({ rpc: { reserve_video: { error: { message: "blocked" } } } });
    expect(await reserveVideo(db, "u", "g")).toMatchObject({ ok: false, status: 403 });
    const revise = fake({ rpc: { reserve_video: { error: { message: "revise_first" } } } });
    expect(await reserveVideo(revise.db, "u", "g")).toEqual({ ok: false, status: 409, reason: "revise_first" });
    const making = fake({ rpc: { reserve_video: { error: { message: "still_making" } } } });
    expect(await reserveVideo(making.db, "u", "g")).toEqual({ ok: false, status: 409, reason: "Your free video is still being made. Give it a few minutes, then try again." });
  });
  it("unknown rpc error throws (becomes a 500, not a silent success)", async () => {
    const { db } = fake({ rpc: { reserve_video: { error: { message: "boom" } } } });
    await expect(reserveVideo(db, "u", "g")).rejects.toThrow(/boom/);
  });
  it("trial bucket marks the video as trial", async () => {
    const { db, log } = fake({ rpc: { reserve_video: { data: "trial" } } });
    const r = await reserveVideo(db, "u", "g");
    expect(r).toMatchObject({ ok: true, isTrial: true });
    expect(log.find((x) => x.op === "update")?.arg).toEqual({ is_trial: true });
  });
});

describe("free video farming", () => {
  it("free videos stop after 7 tries that reached a recipe, or 25 tries in all", async () => {
    for (const [planned, freeTries, allowed] of [[6, 6, true], [7, 7, false], [0, 24, true], [0, 25, false]] as const) {
      const f = fake({ planned, freeTries, rpc: { reserve_video: { data: "plan" } } });
      await reserveVideo(f.db, "u", "g");
      expect(f.rpcArgs[0]).toMatchObject({ p_allow_trial: allowed });
    }
  });
  it("aliases of one inbox are one person", () => {
    for (const e of ["jdoe@gmail.com", "J.Doe+2@Gmail.com ", "j.d.o.e@googlemail.com"]) expect(inboxKey(e)).toBe("jdoe@gmail.com");
    expect(inboxKey("a.b+x@studio.com")).toBe("a.b@studio.com"); // dots matter elsewhere
  });
});

describe("refundVideo", () => {
  it("not_found for someone else's video", async () => {
    expect(await refundVideo(fake({ video: null }).db, "u", "v")).toBe("not_found");
  });
  it("passes on what the database decided (states and cap are tested in packages/db)", async () => {
    for (const [data, out] of [["ok", "refunded"], ["capped", "capped"], ["bad_status", "not_refundable"]] as const) {
      expect(await refundVideo(fake({ video: { id: "v", status: "x" }, rpc: { close_video: { data } } }).db, "u", "v")).toBe(out);
    }
    await expect(refundVideo(fake({ video: { id: "v", status: "x" }, rpc: { close_video: { error: { message: "down" } } } }).db, "u", "v")).rejects.toThrow(/down/);
  });
});

describe("watchKey", () => {
  const v = { status: "ready", is_trial: true, master_key: "M", preview_key: "P" };
  it("a free video never gives its master, a paid one only after the checks", () => {
    expect(watchKey(v)).toBe("P");
    expect(watchKey({ ...v, preview_key: null })).toBeNull();
    for (const status of ["awaiting_approval", "approved", "posted"]) expect(watchKey({ ...v, status })).toBe("M"); // paid: unlocked
    expect(watchKey({ ...v, is_trial: false })).toBe("M");
    expect(watchKey({ ...v, is_trial: false, status: "validating" })).toBeNull();
  });
  it("errors are plain and only for failed videos", () => {
    expect(plainVideoError({ status: "ready", error: "x" })).toBeNull();
    expect(plainVideoError({ status: "failed", error: "Daily refund limit reached" })).not.toMatch(/credit is back/);
  });
});

import { ipBucket, maybeClaimTrial } from "./videos";

describe("ipBucket", () => {
  it("drops the last IPv4 octet and adds the UTC day", () => {
    const t = Date.parse("2026-12-11T23:00:00Z");
    expect(ipBucket("1.2.3.4", t)).toBe("1.2.3|2026-12-11");
    expect(ipBucket("1.2.3.200", t)).toBe(ipBucket("1.2.3.4", t));
    expect(ipBucket("2001:db8:1:2::1", t)).toBe("2001:db8:1|2026-12-11");
  });
});

describe("maybeClaimTrial", () => {
  const mk = (o: { trialUsed?: string | null; email?: string; bal?: { remaining: number }[]; dev?: boolean; game?: boolean; claim?: boolean }) => {
    const calls: { name: string; args: any }[] = [];
    const db: any = {
      from: (t: string) => {
        const b: any = { select: () => b, eq: () => b };
        b.maybeSingle = async () =>
          t === "profiles" ? { data: { email: o.email ?? "A@Gmail.com ", trial_used_at: o.trialUsed ?? null } }
          : t === "devices" ? { data: o.dev === false ? null : { install_id_hash: "inst" } }
          : { data: o.game === false ? null : { universe_id: 77 } };
        return b;
      },
      rpc: async (name: string, args: any) => {
        calls.push({ name, args });
        return name === "credit_balance" ? { data: o.bal ?? [] } : { data: o.claim ?? true, error: null };
      },
    };
    return { db, calls };
  };
  const a = { userId: "u", deviceId: "d", gameId: "g", ip: "1.2.3.4", hash: (v: string) => `h(${v})` };

  it("claims with hashed email, device install hash, hashed universe and ip bucket", async () => {
    const { db, calls } = mk({});
    expect(await maybeClaimTrial(db, a)).toBe(true);
    const c = calls.find((x) => x.name === "claim_trial")!.args;
    expect(c).toMatchObject({ p_user: "u", p_email_hash: "h(a@gmail.com)", p_install_hash: "inst", p_universe: "h(77)" });
    expect(c.p_ip24_day_hash).toMatch(/^h\(1\.2\.3\|\d{4}-\d\d-\d\d\)$/);
  });
  it("never claims when already used, disposable email, has credits, or device/game missing", async () => {
    for (const o of [{ trialUsed: "x" }, { email: "x@mailinator.com" }, { bal: [{ remaining: 2 }] }, { dev: false }, { game: false }]) {
      const { db, calls } = mk(o);
      expect(await maybeClaimTrial(db, a)).toBe(false);
      expect(calls.some((x) => x.name === "claim_trial")).toBe(false);
    }
  });
  it("returns false when claim_trial refuses", async () => {
    expect(await maybeClaimTrial(mk({ claim: false }).db, a)).toBe(false);
  });
});
