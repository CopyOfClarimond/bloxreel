import type { MomentSignal } from "./formats";
import { PLATFORMS, type Platform } from "./status";

export const HOOK_STRUCTURES = [
  "number-claim", "pov", "contradiction", "curiosity-named", "authority-data", "list",
  "visual-cut", "confession", "question-claim", "negative", "demo-first", "identity-call",
  "open-loop", "results-first", "today-years-old", "tried-so-you-dont", "x-vs-y",
] as const;
export type HookStructure = (typeof HOOK_STRUCTURES)[number];

export const HOOK_PLACEHOLDERS = ["game", "number", "item", "rarity", "time"] as const;
export type HookPlaceholder = (typeof HOOK_PLACEHOLDERS)[number];

export type SeedHook = {
  id: string;
  structure: HookStructure;
  template: string;
  needs: MomentSignal[];
  platforms: Platform[];
};

type Row = [HookStructure, string, MomentSignal[]];

// Numbers only ever come from {number}/{time}, filled from the real event log.
const ROWS: Row[] = [
  ["number-claim", "{number} coins in {time} in {game}", ["number_jump"]],
  ["number-claim", "I hit {number} in {time}", ["number_jump"]],
  ["number-claim", "{game}: {number} gems, {time} flat", ["number_jump"]],
  ["number-claim", "From zero to {number} in {game}", ["number_jump", "before_after"]],
  ["pov", "POV: you hatch a {rarity} {item}", ["rarity_popup"]],
  ["pov", "POV: your first {rarity} drop", ["rarity_popup"]],
  ["pov", "POV: {game} finally gives you {item}", ["rarity_popup"]],
  ["pov", "POV: the {item} actually drops", ["rarity_popup", "big_effect"]],
  ["contradiction", "Stop rebirthing early in {game}", ["number_jump"]],
  ["contradiction", "Never buy the {item} first", ["comparison_pair"]],
  ["contradiction", "Everyone upgrades {item} wrong", ["comparison_pair"]],
  ["contradiction", "Skip the {item}, do this instead", ["number_jump"]],
  ["curiosity-named", "This {game} {item} is quietly broken", ["big_effect"]],
  ["curiosity-named", "The {item} nobody talks about", ["big_effect"]],
  ["curiosity-named", "Why this {item} feels illegal", ["big_effect", "number_jump"]],
  ["curiosity-named", "{game} hides a strong {item}", ["secret_spot"]],
  ["authority-data", "{time} in {game} taught me this", ["full_run"]],
  ["authority-data", "{time} of {game}, one big lesson", ["full_run"]],
  ["authority-data", "After {time} of {game}, this", ["full_run", "before_after"]],
  ["list", "{number} {game} tips nobody shares", ["full_run"]],
  ["list", "{number} things {game} never tells you", ["secret_spot"]],
  ["list", "Top {number} {item} picks in {game}", ["comparison_pair"]],
  ["list", "{number} {item} mistakes to avoid", ["near_miss"]],
  ["visual-cut", "{item} goes off", ["big_effect"]],
  ["visual-cut", "Instant {rarity}", ["rarity_popup", "big_effect"]],
  ["visual-cut", "{game} gets wild fast", ["scene_change", "sound_peak"]],
  ["confession", "I wasted {time} doing this wrong", ["before_after"]],
  ["confession", "I ignored {item} for {time}", ["number_jump"]],
  ["confession", "I was wrong about {item}", ["comparison_pair"]],
  ["confession", "I played {game} wrong until now", ["full_run"]],
  ["question-claim", "Why is nobody playing {game}? Seriously", ["big_effect", "scene_change"]],
  ["question-claim", "Why does nobody use {item}? It's strong", ["comparison_pair"]],
  ["question-claim", "Is {game} underrated? Look at this", ["big_effect"]],
  ["question-claim", "Why is {item} this good in {game}?", ["number_jump"]],
  ["negative", "Most players play {game} wrong", ["full_run"]],
  ["negative", "You're using {item} wrong", ["comparison_pair"]],
  ["negative", "Most skip {item}. Big mistake", ["number_jump"]],
  ["negative", "Don't touch {item} in {game}", ["near_miss"]],
  ["demo-first", "{item} in action", ["big_effect"]],
  ["demo-first", "Watch the {item} land", ["rarity_popup"]],
  ["demo-first", "{game}, no talking needed", ["sound_peak", "big_effect"]],
  ["identity-call", "If you love {game}, watch this", ["big_effect"]],
  ["identity-call", "Simulator fans, this one's yours", ["number_jump"]],
  ["identity-call", "Grinding {game}? Watch this", ["full_run"]],
  ["open-loop", "Wait till you see behind this door", ["secret_spot"]],
  ["open-loop", "Watch what the {item} does", ["big_effect"]],
  ["open-loop", "Keep watching for the {rarity}", ["rarity_popup"]],
  ["open-loop", "Something odd happens at the end", ["near_miss", "big_effect"]],
  ["results-first", "Result first: {number} in {time}", ["number_jump"]],
  ["results-first", "Final result: {item} maxed", ["before_after"]],
  ["results-first", "Here's {time} of {game} progress", ["before_after", "number_jump"]],
  ["today-years-old", "Today I learned this about {game}", ["secret_spot"]],
  ["today-years-old", "Found this {game} trick today", ["secret_spot"]],
  ["today-years-old", "Today years old: {item} does this", ["big_effect"]],
  ["tried-so-you-dont", "I tried {item} so you don't", ["near_miss"]],
  ["tried-so-you-dont", "I tested {item} so you don't have to", ["comparison_pair"]],
  ["tried-so-you-dont", "Tried the {game} grind so you don't", ["full_run"]],
  ["x-vs-y", "Cheap vs best {item} in {game}", ["comparison_pair"]],
  ["x-vs-y", "{item}: free vs paid", ["comparison_pair"]],
  ["x-vs-y", "Early vs late {game}: huge gap", ["before_after"]],
];

export const SEED_HOOKS: SeedHook[] = ROWS.map(([structure, template, needs], i) => ({
  id: `h${String(i + 1).padStart(3, "0")}`,
  structure,
  template,
  needs,
  platforms: [...PLATFORMS],
}));

/** Replaces every {placeholder}; throws if one has no value so a raw template never ships. */
export function fillHook(template: string, values: Partial<Record<HookPlaceholder, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const v = values[key as HookPlaceholder];
    if (v === undefined) throw new Error(`Unfilled hook placeholder: {${key}}`);
    return String(v);
  });
}
