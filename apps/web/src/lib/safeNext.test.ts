import { describe, expect, it } from "vitest";
import { safeNext } from "./safeNext";

describe("safeNext", () => {
  it("keeps paths on our site", () => {
    expect(safeNext("/link?code=ABCD-2345")).toBe("/link?code=ABCD-2345");
    expect(safeNext(null)).toBe("/app");
  });
  it("blocks anything a browser would read as another site", () => {
    for (const bad of ["//evil.com", "/\\evil.com", "/\t/evil.com", "/\n/evil.com", "https://evil.com", "javascript:alert(1)", ""]) expect(safeNext(bad)).toBe("/app");
  });
});
