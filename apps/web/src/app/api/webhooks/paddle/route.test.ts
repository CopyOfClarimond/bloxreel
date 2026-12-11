import { createHmac } from "node:crypto";
import { Webhooks } from "@paddle/paddle-node-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

const env: Record<string, string | undefined> = { PADDLE_WEBHOOK_SECRET: "whsec_test" };
const process_ = vi.hoisted(() => vi.fn(async () => "ok"));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/env", () => ({ serverEnv: () => env }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({}) }));
vi.mock("@/lib/server/guard", () => ({
  fail: (status: number, error: string) => Response.json({ error }, { status }),
  unavailable: () => Response.json({ error: "Service not configured" }, { status: 503 }),
}));
vi.mock("@/lib/server/paddle", () => ({ processPaddleEvent: process_ }));
import { POST } from "./route";

const body = JSON.stringify({ event_id: "evt_1", event_type: "transaction.completed", occurred_at: "2026-12-11T10:00:00.000000Z", notification_id: "n", data: { id: "txn_1" } });
const sign = (raw: string, secret = "whsec_test", ts = Math.floor(Date.now() / 1000)) => `ts=${ts};h1=${createHmac("sha256", secret).update(`${ts}:${raw}`).digest("hex")}`;
const req = (raw: string, sig?: string) => new Request("http://x/api/webhooks/paddle", { method: "POST", body: raw, headers: sig ? { "paddle-signature": sig } : {} });

beforeEach(() => {
  // Real entity mapping needs a full Paddle payload; this suite is about the signature, so only mapping is stubbed.
  vi.spyOn(Webhooks, "fromJson").mockReturnValue({ eventId: "evt_1", eventType: "transaction.completed" } as never);
  process_.mockClear();
  env.PADDLE_WEBHOOK_SECRET = "whsec_test";
});

describe("paddle webhook route", () => {
  it("503 when the secret is missing", async () => {
    delete env.PADDLE_WEBHOOK_SECRET;
    expect((await POST(req(body, sign(body)))).status).toBe(503);
  });
  it("400 without a signature header", async () => {
    expect((await POST(req(body))).status).toBe(400);
  });
  it("400 on a wrong secret, a tampered body and an old timestamp; nothing processed", async () => {
    expect((await POST(req(body, sign(body, "other")))).status).toBe(400);
    expect((await POST(req(body + " ", sign(body)))).status).toBe(400);
    expect((await POST(req(body, sign(body, "whsec_test", Math.floor(Date.now() / 1000) - 600)))).status).toBe(400);
    expect(process_).not.toHaveBeenCalled();
  });
  it("valid signature on the raw body is processed", async () => {
    const r = await POST(req(body, sign(body)));
    expect(r.status).toBe(200);
    expect(process_).toHaveBeenCalledTimes(1);
    expect((process_.mock.calls[0] as unknown[])[1]).toMatchObject({ eventId: "evt_1", eventType: "transaction.completed" });
  });
  it("500 when processing throws, so Paddle retries", async () => {
    process_.mockRejectedValueOnce(new Error("db"));
    expect((await POST(req(body, sign(body)))).status).toBe(500);
  });
});
