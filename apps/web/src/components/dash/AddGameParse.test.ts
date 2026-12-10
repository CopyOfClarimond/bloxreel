import { describe, expect, it } from "vitest";
import { parsePlaceId } from "./AddGameParse";

describe("parsePlaceId", () => {
  it("reads links and bare ids", () => {
    expect(parsePlaceId("https://www.roblox.com/games/920587237/Adopt-Me")).toBe("920587237");
    expect(parsePlaceId("roblox.com/de/games/123456?x=1")).toBe("123456");
    expect(parsePlaceId(" 4924922222 ")).toBe("4924922222");
  });
  it("rejects the rest", () => {
    for (const bad of ["", "hello", "https://example.com/games/12345", "https://roblox.com/users/12345", "12"]) expect(parsePlaceId(bad)).toBeNull();
  });
});
