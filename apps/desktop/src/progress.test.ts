import { expect, test } from "vitest";
import { nextPhase, progress, track, type Phase, type Tracked } from "./progress";
import type { VideoState } from "./pipeline";

const run: [VideoState["stage"], number][] = [["waiting", 0], ["recording", 0], ["recording", 0.9], ["editing", 0], ["editing", 1], ["uploading", 0], ["uploading", 1],
  ["editing", 0], ["editing", 0.2], ["editing", 1], ["uploading", 0], ["uploading", 1], ["done", 1]];

test("a whole run goes through every step once, forward only", () => {
  let v: Tracked | undefined, now = 0, last = -1;
  const seen: Phase[] = [];
  for (const [stage, p] of run) {
    v = track(v, { id: "a", stage, p }, (now += 4000));
    if (seen.at(-1) !== v.phase) seen.push(v.phase);
    const { done } = progress(v, now);
    expect(done).toBeGreaterThanOrEqual(last);
    last = done;
  }
  expect(seen).toEqual(["start", "play", "moments", "clips", "story", "cut", "save", "done"]);
});

test("failure ends any step and time left is readable", () => {
  expect(nextPhase("cut", { stage: "failed", p: 0 })).toBe("failed");
  expect(progress({ id: "a", stage: "recording", p: 0, phase: "play", since: 0 }, 0).left).toBe("About 6 minutes left");
  expect(progress({ id: "a", stage: "uploading", p: 1, phase: "save", since: 0 }, 9000).left).toBe("Less than a minute left");
});
