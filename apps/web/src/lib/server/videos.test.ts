/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";
import { refundVideo, reserveVideo } from "./videos";

type Rec = { table: string; op: string; arg?: unknown; filters: Record<string, unknown> };
// Tiny chainable fake: records writes, answers selects from `rows`.
function fake(o: { game?: boolean; video?: { id: string; status: string } | null; rpc?: Record<string, { data?: unknown; error?: { message: string } | null }> }) {
  const log: Rec[] = [];
  const db = {
    from(table: string) {
      const rec: Rec = { table, op: "select", filters: {} };
      const b: any = {
        select: () => b,
        insert: (arg: unknown) => { rec.op = "insert"; rec.arg = arg; log.push(rec); return Promise.resolve({ error: null }); },
        update: (arg: unknown) => { rec.op = "update"; rec.arg = arg; return b; },
        delete: () => { rec.op = "delete"; return b; },
        eq: (k: string, v: unknown) => { rec.filters[k] = v; return b; },
        maybeSingle: async () => ({ data: table === "games" ? (o.game === false ? null : { id: "g" }) : (o.video ?? null) }),
        then: (res: (v: unknown) => unknown) => { log.push(rec); return Promise.resolve({ error: null }).then(res); },
      };
      return b;
    },
    rpc: async (name: string) => o.rpc?.[name] ?? { data: null, error: null },
  };
  return { db: db as never, log };
}

describe("reserveVideo", () => {
  it("404 when the game is not the user's, nothing written", async () => {
    const { db, log } = fake({ game: false });
    expect(await reserveVideo(db, "u", "g", "real")).toEqual({ ok: false, status: 404, reason: "no_game" });
    expect(log).toHaveLength(0);
  });
  it("402 and the unpaid row is deleted when no credits", async () => {
    const { db, log } = fake({ rpc: { reserve_video: { error: { message: "no_credits" } } } });
    expect(await reserveVideo(db, "u", "g", "real")).toEqual({ ok: false, status: 402, reason: "no_videos_left" });
    expect(log.some((r) => r.op === "delete" && r.table === "videos")).toBe(true);
  });
  it("403 when blocked", async () => {
    const { db } = fake({ rpc: { reserve_video: { error: { message: "blocked" } } } });
    expect(await reserveVideo(db, "u", "g", "ai")).toMatchObject({ ok: false, status: 403 });
  });
  it("unknown rpc error throws (becomes a 500, not a silent success)", async () => {
    const { db } = fake({ rpc: { reserve_video: { error: { message: "boom" } } } });
    await expect(reserveVideo(db, "u", "g", "real")).rejects.toThrow(/boom/);
  });
  it("trial bucket marks the video as trial; ai kind sets has_ai", async () => {
    const { db, log } = fake({ rpc: { reserve_video: { data: "trial" } } });
    const r = await reserveVideo(db, "u", "g", "real");
    expect(r).toMatchObject({ ok: true, isTrial: true });
    expect(log.find((x) => x.op === "update")?.arg).toEqual({ is_trial: true });
    const ai = fake({ rpc: { reserve_video: { data: "plan" } } });
    await reserveVideo(ai.db, "u", "g", "ai");
    expect(ai.log.find((x) => x.op === "insert")?.arg).toMatchObject({ has_ai: true, type: "ai_hook", status: "reserved" });
  });
});

describe("refundVideo", () => {
  it("not_found for someone else's video", async () => {
    expect(await refundVideo(fake({ video: null }).db, "u", "v")).toBe("not_found");
  });
  it("only refunds unfinished states", async () => {
    expect(await refundVideo(fake({ video: { id: "v", status: "posted" } }).db, "u", "v")).toBe("not_refundable");
    expect(await refundVideo(fake({ video: { id: "v", status: "approved" } }).db, "u", "v")).toBe("not_refundable");
  });
  it("refunds a failed video and marks it refunded", async () => {
    const { db, log } = fake({ video: { id: "v", status: "failed" }, rpc: { refund_video: { data: true } } });
    expect(await refundVideo(db, "u", "v")).toBe("refunded");
    expect(log.find((x) => x.op === "update")?.arg).toMatchObject({ status: "refunded" });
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
