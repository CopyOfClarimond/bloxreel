import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/api", () => ({ hashId: (s: string) => s }));
vi.mock("@/lib/supabase/admin", () => ({}));
import { genUserCode, matchDevice, pollDecision, USER_CODE_RE } from "./device";

const row = { user_id: null, approved_at: null, expires_at: new Date(Date.now() + 1e5).toISOString(), attempts: 0 };

describe("device", () => {
  it("user code format", () => expect(genUserCode()).toMatch(USER_CODE_RE));
  it("poll states", () => {
    const now = Date.now();
    expect(pollDecision(row, now, null)).toBe("pending");
    expect(pollDecision(row, now, 1000)).toBe("slow_down");
    expect(pollDecision({ ...row, expires_at: new Date(now - 1).toISOString() }, now, null)).toBe("expired");
    expect(pollDecision({ ...row, attempts: -1 }, now, null)).toBe("denied");
    expect(pollDecision({ ...row, user_id: "u", approved_at: "x" }, now, 1)).toBe("approved");
  });
  it("wrong install id rejected", () => {
    const d = { id: "d", user_id: "u", install_id_hash: "a", revoked_at: null };
    expect(matchDevice(d, "b")).toBeNull();
    expect(matchDevice(d, "a")).toEqual({ deviceId: "d", userId: "u" });
  });
});
