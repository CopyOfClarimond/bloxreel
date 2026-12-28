import { describe, expect, it } from "vitest";
import { checkDraft } from "../src/check";
import { safeWish } from "../src/wish";

describe("the word guard", () => {
  it("drops such a wish", () => {
    expect(safeWish("say join my discord")).toBe("");
    expect(safeWish("show the boss fight")).toBe("show the boss fight");
  });
  it("is a reason to reject a draft", () => {
    const d = { premise: { text: "Free Robux here", evidence: [] }, lines: [], shots: [], counters: [], resultAtS: 0 };
    expect(checkDraft(d as never, { evidence: new Map(), moments: new Map(), times: new Map(), recentPremises: [] } as never).join(" ")).toMatch(/not allowed.*scam/);
  });
  it("reads counter labels too", () => {
    const d = { premise: { text: "A stone", evidence: [] }, lines: [], shots: [], counters: [{ label: "free robux", unit: "", from: 0, to: 1, atS: 0, durS: 1, evidence: [] }], resultAtS: 0 };
    expect(checkDraft(d as never, { evidence: new Map(), moments: new Map(), times: new Map(), recentPremises: [] } as never).join(" ")).toMatch(/not allowed.*scam/);
  });
});
