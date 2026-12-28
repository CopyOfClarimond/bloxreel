import { describe, expect, it } from "vitest";
import { autopilotBlocked } from "./plan";
import type { Game, Social } from "./types";

const tt: Social = { platform: "tiktok", set: 1, connected: true };
const game = (privacy: "PUBLIC_TO_EVERYONE" | null, platforms: Game["platforms"] = ["tiktok"]): Pick<Game, "settings" | "platforms"> => ({
  platforms,
  settings: { times: ["18:00"], perDay: 1, timezone: "UTC", socialSet: 1, tiktok: privacy && { privacy, comments: true, duet: false, stitch: false, commercial: { on: false, yourBrand: false, branded: false } } },
});

describe("autopilotBlocked", () => {
  it("blocks only a connected TikTok of the game's set with no saved privacy", () => {
    expect(autopilotBlocked(game(null), [tt])).toBe(true);
    expect(autopilotBlocked(game("PUBLIC_TO_EVERYONE"), [tt])).toBe(false);
    expect(autopilotBlocked(game(null, ["youtube"]), [tt])).toBe(false);
    expect(autopilotBlocked(game(null), [{ ...tt, set: 2 }])).toBe(false);
    expect(autopilotBlocked(game(null), [{ ...tt, connected: false }])).toBe(false);
  });
});
