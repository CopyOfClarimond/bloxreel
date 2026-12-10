import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/admin", () => ({}));
import { parseKeyRing, signState, verifyState, type StatePayload } from "./oauth";

const p: StatePayload = { state: "s", verifier: "v", platform: "tiktok", userId: "u", exp: Date.now() + 1000 };

describe("oauth", () => {
  it("rejects tampered state", () => {
    const c = signState(p, "secret");
    expect(verifyState(c, "secret")?.state).toBe("s");
    expect(verifyState(c.replace(/^./, "x"), "secret")).toBeNull();
    expect(verifyState(c, "other")).toBeNull();
  });
  it("key ring picks highest", () => {
    const k = Buffer.alloc(32, 1).toString("base64");
    expect(parseKeyRing(`1:${k},3:${k}`)?.current).toBe(3);
  });
});
