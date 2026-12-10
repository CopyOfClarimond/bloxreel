import type { Recipe } from "@bloxreel/shared";
import type { ClipInfo } from "../src/types";

export const clips: Record<string, ClipInfo> = {
  a: { path: "a.mp4", durationS: 8, width: 1920, height: 1080, fps: 30 },
  b: { path: "b.mp4", durationS: 8, width: 1920, height: 1080, fps: 30 },
};

export function makeRecipe(over: Partial<Recipe> = {}): Recipe {
  return {
    version: 1, format: "payoff-first", hookId: "h1", hookText: "Wait for it", videoType: "gameplay_highlight",
    lengthS: 30,
    shots: [
      { clipId: "a", startS: 0, endS: 2 },
      { clipId: "b", startS: 0, endS: 8 },
      { clipId: "a", startS: 0, endS: 8 },
      { clipId: "b", startS: 0, endS: 8 },
    ],
    captions: [
      { text: "WAIT FOR IT", atS: 1 },
      { text: "NO WAY", atS: 6 },
      { text: "LEGENDARY DROP", atS: 12 },
    ],
    music: { trackId: "t", energy: "mid" },
    endCard: { gameName: "Test Game", cta: "Play now" },
    experimental: false, language: "en",
    ...over,
  };
}

export const assets = { fontPath: "C:/Windows/Fonts/arialbd.ttf" };
