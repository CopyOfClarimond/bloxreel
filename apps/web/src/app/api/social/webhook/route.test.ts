import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ eq: vi.fn(), lte: vi.fn(), update: vi.fn(), secret: `whsec_${Buffer.from("k".repeat(32)).toString("base64")}` }));
vi.mock("server-only", () => ({}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/env", () => ({ isDemo: false, serverEnv: () => ({ ZERNIO_WEBHOOK_SECRET: h.secret }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({ from: () => ({ update: h.update }) }) }));
import { POST } from "./route";

const send = (reason: string, signed = true, createdAt = "2026-12-20T10:00:00.000Z") => {
  const body = JSON.stringify({ id: "e1", type: "account.disconnected", apiVersion: 2, createdAt, data: { object: { id: "A1" }, reason: { type: reason, message: "m" } } });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", "k".repeat(32)).update(`e1.${ts}.${body}`).digest("base64");
  return POST(new Request("http://x/api", { method: "POST", headers: { "webhook-id": "e1", "webhook-timestamp": ts, "webhook-signature": signed ? `v1,${sig}` : "v1,bad" }, body }));
};

describe("POST /api/social/webhook", () => {
  beforeEach(() => {
    h.lte.mockReset().mockResolvedValue({ error: null });
    h.eq.mockReset().mockReturnValue({ lte: h.lte });
    h.update.mockReset().mockReturnValue({ eq: h.eq });
  });
  it("a dead login marks the account, our own disconnect does not", async () => {
    expect((await send("unintentional")).status).toBe(200);
    expect(h.update).toHaveBeenCalledWith({ status: "needs_reconnect" });
    expect(h.eq).toHaveBeenCalledWith("zernio_account_id", "A1");
    expect(h.lte).toHaveBeenCalledWith("connected_at", "2026-12-20T10:00:00.000Z"); // not one reconnected since
    expect((await send("intentional")).status).toBe(200);
    expect(h.update).toHaveBeenCalledOnce();
  });
  it("refuses a bad signature", async () => {
    expect((await send("unintentional", false)).status).toBe(400);
    expect(h.update).not.toHaveBeenCalled();
  });
  it("a failed write answers 500 so Zernio sends it again", async () => {
    h.lte.mockResolvedValue({ error: { message: "down" } });
    expect((await send("unintentional")).status).toBe(500);
  });
});
