import { expect, it } from "vitest";
import { recAt, splitSpan } from "./film";

const recs = [{ startT: 10, durS: 25 }, { startT: 36.5, durS: 20 }];

it("finds the recording of a second, also in the gap between two recordings", () => {
  expect(recAt(recs, 20)).toBe(recs[0]);
  expect(recAt(recs, 35.4)).toBe(recs[0]);
  expect(recAt(recs, 36)).toBe(recs[1]);
  expect(recAt(recs, 90)).toBe(recs[1]);
  expect(recAt([], 1)).toBeUndefined();
});

it("splits a long take over its recordings and leaves a short one alone", () => {
  expect(splitSpan(recs, { t0: 12, t1: 50, label: "a" })).toEqual([{ t0: 12, t1: 35, label: "a" }, { t0: 36.5, t1: 50, label: "a" }]);
  expect(splitSpan(recs, { t0: 12, t1: 37, label: "a" })).toEqual([{ t0: 12, t1: 35, label: "a" }]); // the rest is under 2 s
  expect(splitSpan(recs, { t0: 33.5, t1: 45, label: "a" })).toEqual([{ t0: 36.5, t1: 45, label: "a" }]);
  expect(splitSpan(recs, { t0: 40, t1: 44, label: "b" })).toEqual([{ t0: 40, t1: 44, label: "b" }]);
});
