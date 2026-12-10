import { describe, expect, it } from "vitest";
import { LIMITS } from "@bloxreel/shared";
import { parseUploadKey, planParts, uploadKey } from "./uploads";

const U = "11111111-1111-4111-8111-111111111111";
const V = "22222222-2222-4222-8222-222222222222";

describe("uploads", () => {
  it("key only from validated ids and round-trips", () => {
    const k = uploadKey(U, V, "final");
    expect(parseUploadKey(k)).toEqual({ userId: U, videoId: V, kind: "final" });
    expect(() => uploadKey(U, "../etc", "final")).toThrow();
  });
  it("part math", () => {
    expect(planParts(1)).toEqual({ partSize: LIMITS.uploadPartBytes, count: 1 });
    expect(planParts(LIMITS.maxVideoBytes)?.count).toBe(20);
    expect(planParts(0)).toBeNull();
  });
});
