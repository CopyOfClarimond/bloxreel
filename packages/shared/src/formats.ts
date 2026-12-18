export const MOMENT_SIGNALS = [
  "number_jump", "rarity_popup", "big_effect", "sound_peak", "scene_change",
  "near_miss", "before_after", "secret_spot", "comparison_pair", "full_run",
  "action", "fail",
] as const;
export type MomentSignal = (typeof MOMENT_SIGNALS)[number];

export const FORMAT_IDS = [
  "rare-moment", "challenge", "physics-fail", "survival", "progression", "comparison", "hidden-mechanic", "satisfying-loop",
] as const;
export type FormatId = (typeof FORMAT_IDS)[number];

/** Story types the writer picks from (docs/CONTENT.md section 2). `needs` is what the footage must show. */
export const STORY_TYPES: { id: FormatId; name: string; needs: string }[] = [
  { id: "rare-moment", name: "Rare moment", needs: "a RARE log line: something the game almost never shows, and its ordinary version" },
  { id: "challenge", name: "Challenge with a stake", needs: "a goal, two or more different attempts, a result" },
  { id: "physics-fail", name: "Physics and fails", needs: "a cause and its fall in one shot" },
  { id: "survival", name: "Survival", needs: "the game's own timer or danger, and who made it" },
  { id: "progression", name: "Progression", needs: "one obstacle that blocks, then gives way" },
  { id: "comparison", name: "Comparison", needs: "the same test for two things, both results" },
  { id: "hidden-mechanic", name: "Hidden mechanic", needs: "the mechanic shown working" },
  { id: "satisfying-loop", name: "Satisfying loop", needs: "strong visuals; little text; one visible change" },
];

/** Labels for the dashboard: story types plus the ids that version 1 recipes in the database still use. */
export const FORMATS: { id: string; name: string }[] = [
  ...STORY_TYPES.map(({ id, name }) => ({ id, name })),
  { id: "payoff-first", name: "Payoff first" },
  { id: "number-go-up", name: "Number go up" },
  { id: "pov", name: "POV" },
  { id: "noob-to-pro", name: "Noob to pro" },
  { id: "tier-list", name: "Rate / tier list" },
  { id: "can-i", name: "Can I...?" },
  { id: "hidden-secret", name: "Hidden secret" },
  { id: "this-vs-that", name: "This vs that" },
  { id: "clutch-fail", name: "Clutch / fail" },
  { id: "underrated-game", name: "Underrated game" },
  { id: "wait-for-it", name: "Wait for it (loop)" },
];
