import type { Recipe } from "@bloxreel/shared";
import type { ClipInfo } from "../src/types";

export const clips: Record<string, ClipInfo> = {
  a: { path: "a.mp4", durationS: 8, width: 2032, height: 1104, fps: 30 },
  b: { path: "b.mp4", durationS: 8, width: 1920, height: 1080, fps: 30 },
};

export function makeRecipe(over: Partial<Recipe> = {}): Recipe {
  return {
    version: 2, format: "challenge", hookText: "One rock blocks the whole map", hookEvidence: [], videoType: "gameplay_highlight",
    story: { goal: "g", obstacle: "o", result: "r" },
    shots: [
      { clipId: "a", startS: 0, endS: 4, speed: 1, frame: "wide" },
      { clipId: "b", startS: 0, endS: 8, speed: 2, frame: "fill", focus: { x: 0.9, y: 0.5, zoom: 1.3 } },
      { clipId: "a", startS: 2, endS: 8, speed: 1, frame: "fill", freezeEndS: 1 },
    ],
    lines: [
      { text: "It needs 500 strength.", atS: 2.6, durS: 2, role: "goal", evidence: [] },
      { text: "So he trains on the tiny rocks.", atS: 5, durS: 2.6, role: "attempt", evidence: [] },
      { text: "The rock: 0. He: 1.", atS: 12, durS: 2, role: "result", evidence: [] },
    ],
    sfx: [{ atS: 5, id: "tick" }, { atS: 11.9, id: "hit" }],
    music: { trackId: "auto", energy: "mid", dipAtS: 10.5 },
    ending: { nameTag: "Test Game" }, lengthS: 15, experimental: false, language: "en",
    ...over,
  };
}

export const assets = { fontPath: "C:/f/font.ttf" };
