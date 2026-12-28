import { expect, it } from "vitest";
import names from "./deny-names.json";
import { DENY, FilmedPlanSchema, HighlightSchema, PathSchema, ScanBodySchema, StepSchema, StoryPlanSchema } from "./highlights";

// The same table runs in Rust (mcp.rs) and against the Luau rule (packages/director/test/director.test.ts).
it.each(names.allowed)("allows %s", (n) => expect(DENY.test(n)).toBe(false));
it.each(names.refused)("refuses %s", (n) => expect(DENY.test(n)).toBe(true));
const shot = { id: "a", title: "A", whyExciting: "w", oneIn: null, evidence: { script: "A.B", line: 1, quote: "q" }, whatTheViewerSees: "s", seconds: 3, camera: "game", group: "g", steps: [{ do: "play", seconds: 5 }] };
const plan = { id: "p", premise: "Can I?", goal: "g", problem: "p", result: "r", shots: [shot, shot, shot] };
it("a story plan: 3 to 6 shots, expect defaults to change", () => {
  expect(StoryPlanSchema.parse(plan).shots[0]!.expect).toBe("change");
  expect(StoryPlanSchema.safeParse({ ...plan, shots: [shot, shot] }).success).toBe(false);
  expect(HighlightSchema.safeParse({ ...shot, steps: [{ do: "prompt", text: "Buy Robux" }] }).success).toBe(false);
});
it.each([{ do: "teleport", to: "~My Plot" }, { do: "look", at: "~Boss" }, { do: "prompt", at: "~Oven" }, { do: "prompt", text: "Cook" }])("accepts %j", (s) => expect(StepSchema.safeParse(s).success).toBe(true));
it.each([
  { do: "prompt" }, { do: "prompt", at: "~AdminDoor" }, { do: "teleport", to: "~A.B" }, { do: "fire_server", remote: "~Event", args: [] },
  { do: "fire_bindable", event: "~Event", side: "client", args: [] }, { do: "set_attribute", on: "~Plot", name: "A", value: 1 }, { do: "play", seconds: 51 },
])("refuses %j", (s) => expect(StepSchema.safeParse(s).success).toBe(false));
it("paths use the list", () => {
  expect(PathSchema.safeParse("Workspace.BananaBoss").success).toBe(true);
  expect(PathSchema.safeParse("ReplicatedStorage.BanPlayer").success).toBe(false);
});

it("see: 1 to 8 jpeg stills, short texts", () => {
  const body = { step: "see", gameId: "g", videoId: "11111111-1111-4111-8111-111111111111", what: "a tower", result: "eight floors", stills: ["/9j/AAAA"] };
  expect(ScanBodySchema.safeParse(body).success).toBe(true);
  for (const bad of [{ stills: [] }, { stills: Array(9).fill("/9j/AAAA") }, { stills: ["iVBOR"] }, { what: "x".repeat(301) }, { result: "x".repeat(201) }]) {
    expect(ScanBodySchema.safeParse({ ...body, ...bad }).success).toBe(false);
  }
});

it("plans saved before from, to and turn still load", () => {
  const shot = { id: "a", title: "t", whyExciting: "", oneIn: null, evidence: { script: "A", line: 1, quote: "" }, whatTheViewerSees: "", seconds: 3, camera: "game", group: "a", steps: [{ do: "wait", seconds: 1 }] };
  const old = { premise: "p", goal: "g", problem: "o", result: "r" };
  expect(StoryPlanSchema.parse({ ...old, id: "p", shots: [shot, shot, shot] })).toMatchObject({ from: "", to: "", turn: "" });
  expect(FilmedPlanSchema.parse({ ...old, facts: [], shots: [] }).turn).toBe("");
});
