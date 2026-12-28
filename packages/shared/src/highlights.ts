import { z } from "zod";

// Highlights: the moments worth filming in a game (a boss intro, a giant fall, a 1 in 10,000 throw). Found by reading the game's
// code (packages/brain/src/scan.ts), then played on purpose in Play mode through a fixed list of steps: DATA, never code.
// The Luau that runs a step is one audited template (packages/director/src/trigger.luau); Rust checks every step again.

/**
 * Names that must never be touched: money, saving, moderation, leaving the place. Checked on every path, and on every string sent to the server.
 * The same two lists and the same rule are in apps/desktop/src-tauri/src/mcp.rs and packages/director/src/trigger.luau; tests compare them.
 */
export const DENY_PARTS = [
  "purchase", "robux", "product", "gamepass", "game pass", "datastore", "data store", "profilestore", "profile store", "publish", "webhook", "marketplace",
  "teleportservice", "teleport service", "teleporttoplace", "teleport to place", "reserveserver", "reserve server", "httpservice", "messaging", "admin",
  "moderat", "report", "delete", "wipe", "resetdata", "reset data", "gift", "trade", "donat", "premium", "subscription", "invite",
];
/** Only as a whole word ("AdminBan", "ban_user"): Banana, Urban, Unsaved and Sidekick are fine. */
export const DENY_WORDS = [
  "ban", "bans", "banned", "banning", "banuser", "banusers", "banplayer", "banplayers", "banlist", "banhammer", "unban", "unbanned",
  "kick", "kicks", "kicked", "kicking", "kickuser", "kickplayer", "kickplayers", "kickall", "votekick",
  "save", "saves", "saved", "saving", "savedata", "savefile", "savegame", "saveplayer", "saveslot", "saveall", "autosave",
];
export const DENY = {
  test(s: string): boolean {
    const words = ` ${s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").replace(/[^A-Za-z]+/g, " ").toLowerCase()} `;
    return DENY_PARTS.some((w) => s.toLowerCase().includes(w)) || DENY_WORDS.some((w) => words.includes(` ${w} `));
  },
};
/** A dot path inside the game, e.g. "ReplicatedStorage.Net.Event". */
export const PathSchema = z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9_ ]+(\.[A-Za-z0-9_ ]+)*$/).refine((p) => !DENY.test(p), "path names something we never touch");
/** A path, or "~Name": the nearest thing of that name (plots are named per player at run time). */
export const PlaceSchema = z.union([PathSchema, z.string().regex(/^~[A-Za-z0-9_ ]{1,60}$/).refine((p) => !DENY.test(p), "place names something we never touch")]);

/**
 * A value sent with a remote. Plain JSON, or an object with "$" for a Roblox type:
 * vector3 {x,y,z}, cframe {c: 12 numbers}, color3 {r,g,b}, instance {path}, player, character, root, userId,
 * serverNow {plus} (server clock + seconds), recorded {id, set} (a value the game sent earlier, with some fields changed).
 */
export type HValue = null | boolean | number | string | HValue[] | { [k: string]: HValue };
export const HValueSchema: z.ZodType<HValue> = z.lazy(() => z.union([
  z.null(), z.boolean(), z.number().finite(), z.string().max(300),
  z.array(HValueSchema).max(64), z.record(z.string().max(60), HValueSchema).refine((o) => Object.keys(o).length <= 64),
]));
export const TYPED = ["vector3", "cframe", "color3", "instance", "player", "character", "root", "userId", "serverNow", "recorded"] as const;

const sec = (max: number) => z.number().min(0).max(max);
export const StepSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("hold"), seconds: sec(60) }), // the Director stands still and leaves the camera to us
  z.object({ do: z.literal("teleport"), to: PlaceSchema }),
  z.object({ do: z.literal("press"), text: z.string().trim().min(1).max(40).refine((t) => !DENY.test(t)) }),
  z.object({ do: z.literal("record"), id: z.string().regex(/^[a-z][a-z0-9_]{0,23}$/), remote: PathSchema, argIs: z.object({ index: z.number().int().min(1).max(4), equals: z.string().max(60) }).optional(), take: z.number().int().min(1).max(4).default(1) }),
  z.object({ do: z.literal("await"), id: z.string().regex(/^[a-z][a-z0-9_]{0,23}$/), seconds: sec(30) }),
  z.object({ do: z.literal("fire_client"), remote: PathSchema, args: z.array(HValueSchema).max(6) }),
  z.object({ do: z.literal("fire_server"), remote: PathSchema, args: z.array(HValueSchema).max(6) }),
  z.object({ do: z.literal("fire_bindable"), event: PathSchema, side: z.enum(["client", "server"]), args: z.array(HValueSchema).max(6) }),
  // on: "player" or an object of the play session, such as "Workspace" (games often start an event from attributes).
  z.object({ do: z.literal("set_attribute"), on: z.union([z.literal("player"), PathSchema]).default("player"), name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/).refine((n) => !DENY.test(n)), value: z.union([z.number().finite(), z.boolean(), z.string().max(60), z.object({ $: z.literal("serverNow"), plus: z.number().finite().default(0) })]) }),
  // Where the spectacle is, when the game has no camera of its own for it: a point, or a thing that appears (path).
  z.object({ do: z.literal("look"), at: z.union([PlaceSchema, z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() })]) }),
  z.object({ do: z.literal("equip"), tool: z.string().trim().min(1).max(60) }),
  z.object({ do: z.literal("wait"), seconds: sec(30) }),
  // Triggers a ProximityPrompt: at = the prompt, its parent or "~Name"; text = its ActionText or ObjectText.
  z.object({ do: z.literal("prompt"), at: PlaceSchema.optional(), text: z.string().trim().min(1).max(40).refine((t) => !DENY.test(t)).optional() }),
  z.object({ do: z.literal("play"), seconds: z.number().min(1).max(50) }), // the Director plays by itself; never sent to Studio
  // zod 3 cannot refine a member of a discriminated union, so the rule sits on the union.
]).refine((s) => s.do !== "prompt" || !!(s.at || s.text), "prompt needs at or text");
export type Step = z.infer<typeof StepSchema>;

export const CAMERA_HINTS = ["game", "hero", "wide", "follow", "top"] as const;
export const HighlightSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  title: z.string().trim().min(1).max(60),
  /** The name the game itself gives it, shown on screen ("CHRONOS THROW"), if any. */
  gameName: z.string().trim().max(40).default(""),
  whyExciting: z.string().trim().max(300),
  /** Exact odds from the code: 10000 for "1 in 10,000". Null when it is not a chance. */
  oneIn: z.number().positive().max(1e12).nullable(),
  evidence: z.object({ script: z.string().max(200), line: z.number().int().min(0).max(1e6), quote: z.string().max(240) }),
  whatTheViewerSees: z.string().trim().max(300),
  seconds: z.number().min(1).max(50),
  camera: z.enum(CAMERA_HINTS),
  /** Tiers of one thing share a group (normal, 1 in 100, 1 in 10,000); setup runs once per group. */
  group: z.string().regex(/^[a-z0-9-]{1,40}$/),
  /** What the normal, common version is: the setup films it ("an ordinary 100 m throw"). */
  normal: z.string().trim().max(200).default(""),
  setup: z.array(StepSchema).max(12).default([]),
  steps: z.array(StepSchema).min(1).max(12),
  cleanup: z.array(StepSchema).max(6).default([]),
});
export type Highlight = z.infer<typeof HighlightSchema>;

/** One shot of a planned story: a highlight plus what must happen on screen for it to count. */
export const PlannedShotSchema = HighlightSchema.extend({ expect: z.enum(["camera", "change", "none"]).default("change") });
export type PlannedShot = z.infer<typeof PlannedShotSchema>;
const line = z.string().trim().max(200);
/** The first picture, the last one and what goes wrong between them. */
const arc = { from: line.default(""), to: line.default(""), turn: line.default("") };
const premise = z.string().trim().min(1).max(60);
export const StoryPlanSchema = z.object({
  /** The proven video this is a remake of (brain prompts/pool.ts). */
  remake: z.string().max(40).default(""),
  id: z.string().regex(/^[a-z0-9-]{1,40}$/), premise, goal: line, problem: line, result: line, ...arc,
  /** Facts proven by a line of the game's code. */
  facts: z.array(z.object({ text: z.string().trim().min(1).max(120), quote: z.string().min(1).max(240) })).max(6).default([]),
  shots: z.array(PlannedShotSchema).min(3).max(6), // last = the result
});
export type StoryPlan = z.infer<typeof StoryPlanSchema>;
/** What the recipe call carries about the story that was filmed. */
export const FilmedPlanSchema = z.object({
  /** The proven video this is a remake of (brain prompts/pool.ts). */
  remake: z.string().max(40).default(""),
  premise, goal: line, problem: line, result: line, turn: line.default(""), facts: z.array(z.string().max(120)).max(6),
  shots: z.array(z.object({ what: z.string().max(120), filmed: z.boolean() })).max(6),
});
export type FilmedPlan = z.infer<typeof FilmedPlanSchema>;

/** What the scan stores per place: the verified highlights, which one each video used, and the stories not filmed yet. */
export const HighlightCacheSchema = z.object({
  fingerprint: z.string().max(80),
  highlights: z.array(HighlightSchema.extend({ verified: z.boolean().default(false), note: z.string().max(200).default("") })).max(8),
  used: z.array(z.string()).max(50).default([]),
  plans: z.array(StoryPlanSchema).max(12).default([]),
  /** Premises of the stories already filmed for this game: never planned again. */
  told: z.array(z.string().max(60)).max(48).default([]),
  /** The scripts the scan really read. */
  scripts: z.array(z.string().max(300)).max(30).default([]),
});
export type HighlightCache = z.infer<typeof HighlightCacheSchema>;

/** "10,000" -> "1 in 10,000". */
export const oddsText = (oneIn: number | null) => (oneIn ? `1 in ${Math.round(oneIn).toLocaleString("en-US")}` : "");

/** The value with every {"$":"recorded"} replaced by what the game sent (deep copy), its `set` fields written over it ("a.b.c": value). */
export function resolveRecorded(v: HValue, recorded: Map<string, HValue>): HValue {
  if (Array.isArray(v)) return v.map((x) => resolveRecorded(x, recorded));
  if (v && typeof v === "object") {
    if (v.$ === "recorded") {
      const base = recorded.get(String(v.id));
      if (base === undefined) throw new Error(`nothing recorded as "${String(v.id)}"`);
      const out = structuredClone(base);
      for (const [path, val] of Object.entries((v.set ?? {}) as Record<string, HValue>)) {
        const keys = path.split(".");
        let at: HValue = out;
        for (const k of keys.slice(0, -1)) {
          if (!at || typeof at !== "object" || Array.isArray(at)) throw new Error(`cannot set ${path}`);
          at = (at as Record<string, HValue>)[k] ??= {};
        }
        if (!at || typeof at !== "object" || Array.isArray(at)) throw new Error(`cannot set ${path}`);
        (at as Record<string, HValue>)[keys.at(-1)!] = resolveRecorded(val, recorded);
      }
      return out;
    }
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolveRecorded(x, recorded)]));
  }
  return v;
}

/** Every string in a value (for the deny check on what goes to the server). */
export const stringsIn = (v: HValue): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(stringsIn) : v && typeof v === "object" ? [...Object.keys(v), ...Object.values(v).flatMap(stringsIn)] : []);

// ---- what the desktop sends to POST /api/games/scan (same limits in the test kit) ----
const Path = z.string().max(300);
const Hit = z.object({ path: Path, line: z.number().int().min(0).max(1e6), text: z.string().max(200) });
const Index = z.object({
  game: z.string().max(100), scripts: z.array(z.object({ path: Path, cls: z.string().max(40) })).max(800),
  remotes: z.array(z.string().max(340)).max(200), hits: z.array(Hit).max(1500),
});
const Still = z.string().max(200 * 1024).regex(/^\/9j\/[A-Za-z0-9+/]+={0,2}$/);
const Source = z.object({ path: Path, text: z.string().max(40_000) });
/** Source code of a whole scan at most. */
export const SCAN_MAX_BYTES = 1_200_000;
export const ScanBodySchema = z.discriminatedUnion("step", [
  z.object({ step: z.literal("pick"), gameId: z.string().max(100), videoId: z.string().uuid(), index: Index }),
  z.object({ step: z.literal("highlights"), gameId: z.string().max(100), videoId: z.string().uuid(), index: Index, sources: z.array(Source).max(40) }),
  z.object({
    step: z.literal("repair"), gameId: z.string().max(100), videoId: z.string().uuid(), highlight: HighlightSchema.passthrough(), measured: z.string().max(400),
    errors: z.array(z.string().max(300)).max(10), sources: z.array(Source).max(8), stills: z.array(Still).max(3),
  }),
  z.object({ step: z.literal("see"), gameId: z.string().max(100), videoId: z.string().uuid(), what: z.string().max(300), result: z.string().max(200), stills: z.array(Still).min(1).max(8) }),
  z.object({
    step: z.literal("plan"), gameId: z.string().max(100), videoId: z.string().uuid(), index: Index, sources: z.array(Source).max(40),
    highlights: z.array(HighlightSchema.passthrough()).max(8), count: z.number().int().min(1).max(6), avoid: z.array(z.string().max(60)).max(60),
  }),
]);
export type ScanBody = z.infer<typeof ScanBodySchema>;
