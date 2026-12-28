// The proven videos we remake, from the channels the client named (read 2026-12-28; views and links: docs/remake-pool.md).
// Only the form and common opening words are taken, never a script, a voice, footage or a name. Byte-stable, like every system prompt.

export type Card = {
  id: string;
  /** clip = one take with one caption that stays; talk = a voice tells it. */
  as: "clip" | "talk";
  /** The fields a talk gives: its shape and usual look. */
  form?: string;
  opening: string;
  steps: string;
  film: string;
  only: string;
};

/** Strongest first, measured against what the same channel normally gets. */
export const POOL: readonly Card[] = [
  { id: "catch", as: "talk", form: "shape rule, look reveal or punch",
    opening: "Here's a game you probably shouldn't play [at night / if you hate losing / with your brother], because in this game [the goal]. But the catch is, [the odd rule].",
    steps: "the warning; the goal in one line; \"but the catch is\" and the rule, said twice in two ways; what the rule forces you to do; two fails it causes; how close you can get; the name",
    film: "the goal seen from far; the rule happening, clear in one picture; two different fails; the nearest thing to a win",
    only: "the rule is in the code and really gets in the way. \"With your friends\" only when it is about more than one player." },
  { id: "backwards", as: "talk", form: "shape friend, look reveal or punch",
    opening: "In this game you're a [job], but the twist is that [something bad] is actually good. Let me explain.",
    steps: "the twist; what you normally do; the bad thing, on purpose; what it pays; the biggest one",
    film: "the normal way; the bad thing happening; the reward it gives; the most extreme version",
    only: "the game really rewards the thing that sounds bad." },
  { id: "role", as: "talk", form: "shape friend, look comic",
    opening: "In this Roblox game you're a [dream or dangerous role]! Wait, not so fast! At the beginning you're just [a nobody with the smallest thing].",
    steps: "the role at its best; the poor start; the first job; two steps up, each bigger; \"and the best part is\"; will you become [the top] or end up [the funny bottom]?; the name",
    film: "the top of the ladder; the poorest start; the work; one upgrade; the biggest place or thing",
    only: "the game gives you that role. \"You and your friends\" only when it is about more than one player." },
  { id: "trapped", as: "talk", form: "shape friend, look comic or punch",
    opening: "In this Roblox game [the bad thing happens] and you're stuck with it.",
    steps: "the threat; a weak answer that goes wrong; so you do something bigger; that goes wrong as well; the biggest answer; how it ends; the name. Every line is the reason for the next one: \"so\", \"but then\"",
    film: "the threat; the weak answer failing; an upgrade with its price or number; the bigger answer; the end",
    only: "danger, a chase, a clock or a disaster is in the game, and each step is on the recording in that order." },
  { id: "fan", as: "talk", form: "shape friend, look reveal",
    opening: "If you're a fan of [niche] games, where there's [A], [B] and [C], you'll fall in love with this. Because in this game [the one thing that is special].",
    steps: "three things, each with its own picture; the special thing; what it does to you; three examples that climb; save it; the name",
    film: "at least six different pictures that move or glow; the maddest one last",
    only: "the game has many striking things. With few effects take another card." },
  { id: "get-this", as: "talk", form: "shape friend, look punch",
    opening: "You can get THIS [item]. Let me explain. / Only 1 in [N] gets THIS. Let me explain.",
    steps: "the item, big, with the arrow on it; what the game is; how you earn it; the ordinary one; the better one; this one, used",
    film: "the item close and big; the item in use; the way to earn it; the ordinary version",
    only: "exact odds, a price or a condition in the code. Never a gift, a giveaway or \"comment to win\"." },
  { id: "most", as: "talk", form: "shape friend, look punch or comic",
    opening: "This is the most [unfair / cursed / weird] game on Roblox. It drops you in [place] as [role]. You'd think you have to [the obvious]. Wrong.",
    steps: "the claim; where you land and who you are; the obvious guess, then \"wrong\"; what you really do, and the absurd reason; how far that goes; the name",
    film: "the place on arrival; the obvious thing; the real job; its absurd result",
    only: "a wrong guess every newcomer would make. The word after \"most\" is an opinion, never a number or a rank." },
  { id: "rage", as: "talk", form: "shape mistake, look punch",
    opening: "This game will make you rage, because you're a [weak thing] who has to [huge goal]. And that's not even why you'll quit.",
    steps: "the goal; the first thing that stops you; \"and that's not even why\"; the real reason, funnier; the worst fail; the trick that works",
    film: "the huge goal; two different fails; the sillier second reason; somebody getting through",
    only: "the game is hard or silly on purpose, and both reasons are real." },
  { id: "come-with-me", as: "talk", form: "shape friend, look comic or punch",
    opening: "Come with me to [build / fix / fill] my [thing]. [A silly, selfish reason.]",
    steps: "the thing in its worst state; the reason; first step; second step; what goes wrong; the finished thing from the same side; a dry last line",
    film: "the empty or ugly start; each step of the work; the finished thing from the same place",
    only: "something the player builds, decorates, cooks or grows, and it looks poor at the start." },
  { id: "three", as: "talk", form: "shape missed, look punch",
    opening: "3 [things / places / ways] in this game you have to try, and number 3 [a true, strong claim].",
    steps: "the promise; one, two and three, each with its own little twist; the last is the maddest",
    film: "three really different things, each doing its job",
    only: "all three are filmed working. Never three different games." },
  { id: "in-this-town", as: "talk", form: "shape legend or rule, look reveal",
    opening: "In this [town / tower / ocean], [the game's real rule].",
    steps: "the rule in the first three seconds; two quick funny examples; a plan; the rule hits; the twist that comes from the rule; and you can play it",
    film: "the rule in one picture; two things or characters it happens to; the plan failing; the twist",
    only: "the rule and the twist are in the game. No invented family, no invented backstory." },
  { id: "how-did-i", as: "clip",
    opening: "how did i get THIS from a BAD [throw / roll / hit] 💀",
    steps: "the bar or the timing goes wrong and the game itself says so; the thing flies on and on; the numbers climb; the absurd result; stop",
    film: "one take without a cut: the game's own bad mark, the flight, the reveal of the result",
    only: "the game shows how good an action was (a bar, a mark, a score), and its code can really pay out a big result after a bad one." },
  { id: "btw", as: "clip",
    opening: "first [throw / roll / hatch] btw 💀 / 1 in [N] [throw / roll] btw 💀",
    steps: "the ordinary start; the action; the long way; the world goes strange; the reveal; stop on the name or the odds",
    film: "one take without a cut, from the start of the action to the reveal",
    only: "\"first\" only when that shot is the first time the action is done in this recording, started the way a player does it, with nothing forced (no attribute, no remote) and no rare result claimed. For a rare result that the app starts itself, take the version with the odds." },
  { id: "shift", as: "clip",
    opening: "starting my shift at [the place in the game] 🥀",
    steps: "arriving; the work; it gets too much; one clear fail or a bad score; stop",
    film: "one long take of the work with everything going on, and the game's own result (stars, money, a customer leaving)",
    only: "the player has a job in the game and can be bad at it." },
  { id: "tour", as: "clip",
    opening: "[my tiny / my first / the worst] [house / shop / base] tour 💅",
    steps: "the proud first look; two or three corners, each worse or stranger; the worst corner last",
    film: "the character walking through one place; three different corners",
    only: "a place the player owns or runs, with something funny or poor in it." },
  { id: "how-is-this", as: "clip",
    opening: "how is this ROBLOX 😳",
    steps: "the most beautiful or fastest picture at once; a new view before it gets boring; the number or the size goes up; stop at the top",
    film: "the best looking place or the fastest ride, from three views",
    only: "it really looks unlike other Roblox games. Never for a plain blocky simulator." },
];

export const POOL_IDS = POOL.map((c) => c.id);
export const cardOf = (id?: string): Card | undefined => POOL.find((c) => c.id === id);
/** For the weekly search: which of our cards a trend belongs to. */
export const POOL_NAMES = POOL.map((c) => `${c.id} (${c.opening.split(/[.!/]/)[0]!.trim()})`).join("; ");

export const POOL_PLAN = POOL.map((c) => `- ${c.id} (${c.as}). Opening: "${c.opening}" Film: ${c.film}. Only when: ${c.only}`).join("\n");

const how = (as: Card["as"]) => POOL.filter((c) => c.as === as).map((c) => `- ${c.id}${c.form ? ` (${c.form})` : ""}. Opening: "${c.opening}" Steps: ${c.steps}. Only when: ${c.only}`).join("\n");
export const POOL_TALK = how("talk");
export const POOL_CLIP = how("clip");
