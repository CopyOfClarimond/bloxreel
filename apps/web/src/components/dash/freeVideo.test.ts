import { describe, expect, it } from "vitest";
import { freeVideoState, versions } from "./freeVideo";

const v = (status: string, createdAt: number, isTrial = true) => ({ status, createdAt, isTrial }) as Parameters<typeof freeVideoState>[0][number];

describe("versions", () => {
  it("keeps the live chain in order and drops failed tries", () => {
    const x = (id: string, status: string, parentId?: string) => ({ id, status, parentId }) as Parameters<typeof versions>[1];
    const all = [x("c", "validating", "b"), x("a", "ready"), x("dead", "failed", "a"), x("b", "ready", "a")];
    for (const of of all.filter((v) => v.id !== "dead")) expect(versions(all, of).map((v) => v.id)).toEqual(["a", "b", "c"]);
    expect(freeVideoState([{ ...v("ready", 1), id: "a" }, { ...v("failed", 2), id: "d", parentId: "a" }])?.state).toBe("ready");
  });
});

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
