import { expect, it } from "vitest";
import { isDisposableEmail } from "./disposable";

it("isDisposableEmail", () => {
  expect(isDisposableEmail("a@mailinator.com")).toBe(true);
  expect(isDisposableEmail("a@x.yopmail.com")).toBe(true);
  expect(isDisposableEmail("A@MAILINATOR.COM")).toBe(true);
  expect(isDisposableEmail("a@gmail.com")).toBe(false);
});
