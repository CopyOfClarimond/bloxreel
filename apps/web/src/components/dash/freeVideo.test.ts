import { describe, expect, it } from "vitest";
import { freeVideoState } from "./freeVideo";

const v = (status: string, createdAt: number, isTrial = true) => ({ status, createdAt, isTrial }) as Parameters<typeof freeVideoState>[0][number];

describe("freeVideoState", () => {
  it("follows the newest free video only", () => {
    expect(freeVideoState([])).toBeNull();
    expect(freeVideoState([v("ready", 9, false)])).toBeNull();
    expect(freeVideoState([v("failed", 1), v("validating", 2)])?.state).toBe("making");
    expect(freeVideoState([v("ready", 3), v("refunded", 1)])?.state).toBe("ready");
    expect(freeVideoState([v("refunded", 4)])?.state).toBe("failed");
    expect(freeVideoState([v("awaiting_approval", 4)])).toBeNull();
  });
});
