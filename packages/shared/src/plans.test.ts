import { expect, it } from "vitest";
import { pricePerVideo } from "./plans";

it("pricePerVideo", () => {
  expect(pricePerVideo("cheap", false)).toBe(0.97);
  expect(pricePerVideo("cheap", true)).toBe(0.81);
  expect(pricePerVideo("pro", false)).toBe(1.63);
  expect(pricePerVideo("pro", true)).toBe(1.36);
});
