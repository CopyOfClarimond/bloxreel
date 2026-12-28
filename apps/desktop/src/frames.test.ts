import { expect, it } from "vitest";
import { isBlind } from "./frames";

const world = Array.from({ length: 2304 }, (_, i) => (i * 37) % 200);
const night = Array.from({ length: 2304 }, (_, i) => 10 + ((i * 13) % 40));
// The game's UI (a quarter of the picture) on flat black.
const uiOnBlack = Array.from({ length: 2304 }, (_, i) => (i < 576 ? (i * 37) % 255 : 0));

it("a dark cutscene in a normal clip passes", () => {
  expect(isBlind([world, uiOnBlack, uiOnBlack, uiOnBlack, world, world, world, world])).toBe(false);
  expect(isBlind(Array(8).fill(night))).toBe(false); // dark, but with things in it
});
it("UI on flat black for the whole clip fails", () => {
  expect(isBlind(Array(8).fill(uiOnBlack))).toBe(true);
  expect(isBlind(Array(3).fill(uiOnBlack))).toBe(false); // too few frames to tell
});
