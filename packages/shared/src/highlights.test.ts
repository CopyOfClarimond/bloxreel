import { expect, it } from "vitest";
import names from "./deny-names.json";
import { DENY, PathSchema } from "./highlights";

// The same table runs in Rust (mcp.rs) and against the Luau rule (packages/director/test/director.test.ts).
it.each(names.allowed)("allows %s", (n) => expect(DENY.test(n)).toBe(false));
it.each(names.refused)("refuses %s", (n) => expect(DENY.test(n)).toBe(true));
it("paths use the list", () => {
  expect(PathSchema.safeParse("Workspace.BananaBoss").success).toBe(true);
  expect(PathSchema.safeParse("ReplicatedStorage.BanPlayer").success).toBe(false);
});
