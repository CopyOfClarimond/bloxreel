import { describe, expect, it } from "vitest";
import { assignSlots, formatSlot } from "./slots";

const U = (d: number, h: number, m = 0) => Date.UTC(2026, 11, d, h, m);
const s = { times: ["09:00", "18:00"], perDay: 2, timezone: "UTC" };
const now = U(10, 10);

describe("assignSlots", () => {
  it("fills daily times in order", () => {
    expect(assignSlots([], 3, s, now)).toEqual([U(10, 18), U(11, 9), U(11, 18)]);
  });
  it("skips taken slots", () => {
    expect(assignSlots([U(10, 18)], 2, s, now)).toEqual([U(11, 9), U(11, 18)]);
  });
  it("respects perDay", () => {
    const three = { times: ["09:00", "12:00", "18:00"], perDay: 2, timezone: "UTC" };
    expect(assignSlots([], 4, three, U(10, 0))).toEqual([U(10, 9), U(10, 12), U(11, 9), U(11, 12)]);
  });
  it("counts off-time posts toward perDay", () => {
    expect(assignSlots([U(11, 7)], 2, s, now)).toEqual([U(10, 18), U(11, 9)]);
  });
  it("a video posted to three platforms takes one place of the day, not three", () => {
    expect(assignSlots([U(11, 9), U(11, 9), U(11, 9)], 2, s, now)).toEqual([U(10, 18), U(11, 18)]);
  });
  it("keeps the wall-clock time across a DST change and survives an unknown zone", () => {
    const ny = { times: ["18:00"], perDay: 1, timezone: "America/New_York" };
    expect(assignSlots([], 2, ny, Date.UTC(2027, 2, 13, 12))).toEqual([Date.UTC(2027, 2, 13, 23), Date.UTC(2027, 2, 14, 22)]);
    expect(assignSlots([], 1, { ...ny, timezone: "Mars/Base" }, now)).toEqual([U(10, 18)]);
  });
  it("uses the game timezone", () => {
    const ny = { times: ["18:00"], perDay: 1, timezone: "America/New_York" };
    const [at] = assignSlots([], 1, ny, U(10, 0));
    expect(at).toBe(U(10, 23)); // 18:00 EST
    expect(formatSlot(at, "America/New_York")).toBe("Thu 6:00 PM");
  });
});
