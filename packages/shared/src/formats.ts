export const MOMENT_SIGNALS = [
  "number_jump", "rarity_popup", "big_effect", "sound_peak", "scene_change",
  "near_miss", "before_after", "secret_spot", "comparison_pair", "full_run",
] as const;
export type MomentSignal = (typeof MOMENT_SIGNALS)[number];

export const FORMAT_IDS = [
  "payoff-first", "number-go-up", "pov", "noob-to-pro", "tier-list", "can-i",
  "hidden-secret", "this-vs-that", "clutch-fail", "underrated-game", "wait-for-it",
] as const;
export type FormatId = (typeof FORMAT_IDS)[number];

export type Format = {
  id: FormatId;
  name: string;
  firstSecond: string;
  beats: string[];
  needs: MomentSignal[];
};

export const FORMATS: Format[] = [
  {
    id: "payoff-first", name: "Payoff first",
    firstSecond: "The biggest reward or number of the run, already on screen",
    beats: ["Rewind with fast cuts showing how it was earned", "Cut back to the payoff"],
    needs: ["rarity_popup", "number_jump"],
  },
  {
    id: "number-go-up", name: "Number go up",
    firstSecond: "A small number with a ticking counter",
    beats: ["Speed-ramped progress", "Counter rolls upward", "Final big number"],
    needs: ["number_jump"],
  },
  {
    id: "pov", name: "POV",
    firstSecond: "POV text over the rare moment itself",
    beats: ["Reaction-style zoom on the reveal", "Celebrate"],
    needs: ["rarity_popup"],
  },
  {
    id: "noob-to-pro", name: "Noob to pro",
    firstSecond: "Split screen: the early character next to the maxed one",
    beats: ["Quick cuts up the progression ladder", "Land on the finished state"],
    needs: ["before_after"],
  },
  {
    id: "tier-list", name: "Rate / tier list",
    firstSecond: "Title card naming the set being rated, plus the first item",
    beats: ["Show 4 to 6 items with a score sticker each", "Save the best for last"],
    needs: ["comparison_pair", "big_effect"],
  },
  {
    id: "can-i", name: "Can I...?",
    firstSecond: "The challenge as text with a visible timer",
    beats: ["Fast run through the loop", "Tension builds near the timer's end", "Result"],
    needs: ["full_run"],
  },
  {
    id: "hidden-secret", name: "Hidden secret",
    firstSecond: "Claim that few players know this spot",
    beats: ["Walk to the location", "Reveal what is there"],
    needs: ["secret_spot"],
  },
  {
    id: "this-vs-that", name: "This vs that",
    firstSecond: "Two items side by side with a which-is-better question",
    beats: ["Test the first item", "Test the second", "Show the verdict"],
    needs: ["comparison_pair"],
  },
  {
    id: "clutch-fail", name: "Clutch / fail",
    firstSecond: "The instant right before it goes wrong",
    beats: ["Near miss", "Recovery and win, or a funny fail"],
    needs: ["near_miss"],
  },
  {
    id: "underrated-game", name: "Underrated game",
    firstSecond: "The best visual moment, with a real player count if one exists",
    beats: ["Three to four of the strongest moments back to back"],
    needs: ["big_effect", "scene_change", "sound_peak"],
  },
  {
    id: "wait-for-it", name: "Wait for it (loop)",
    firstSecond: "Setup moment with a wait-for-it line",
    beats: ["Build up", "Payoff at the very end", "Last frame matches the first so it loops"],
    needs: ["big_effect", "sound_peak"],
  },
];
