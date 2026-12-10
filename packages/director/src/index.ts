import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { MOMENT_SIGNALS } from "@bloxreel/shared";

const normalize = (s: string) => s.replace(/\r\n/g, "\n");
const load = (name: string) => normalize(readFileSync(new URL(`./${name}`, import.meta.url), "utf8"));
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

const DIRECTOR_TEMPLATE = load("director.luau");
const NEXT_TEMPLATE = load("next.luau");
export const DIRECTOR_TEMPLATE_SHA256 = sha(DIRECTOR_TEMPLATE);
export const NEXT_TEMPLATE_SHA256 = sha(NEXT_TEMPLATE);

export const EVENT_PREFIX = "[BLOXREEL]";
export const ACTION_KINDS = ["goTo", "interact", "wait", "lookAround", "jump", "idle"] as const;

const ascii = z.string().max(40).regex(/^[\x20-\x7e]*$/);

export const DirectorConfig = z.object({
  goal: ascii.default("explore"),
  maxSeconds: z.number().int().min(10).max(180).default(60),
  allowed: z.array(z.enum(ACTION_KINDS)).max(ACTION_KINDS.length).default([...ACTION_KINDS]),
  seed: z.number().int().min(0).max(2 ** 31 - 1).default(1),
  rarityWords: z.array(ascii.min(1)).max(20).default(["rare", "epic", "legendary", "mythic", "secret"]),
}).strict();
export type DirectorConfigInput = z.input<typeof DirectorConfig>;

export const NextAction = z.object({
  seq: z.number().int().min(1).max(1_000_000),
  kind: z.enum([...ACTION_KINDS, "stop"]),
  target: z.number().int().min(1).max(1000).optional(),
  x: z.number().finite().min(-1e6).max(1e6).optional(),
  y: z.number().finite().min(-1e6).max(1e6).optional(),
  z: z.number().finite().min(-1e6).max(1e6).optional(),
  secs: z.number().finite().min(0).max(10).optional(),
}).strict();
export type NextActionInput = z.input<typeof NextAction>;

// Luau literal writer. Strings: only [A-Za-z0-9 _.-] stay literal, everything else is a \ddd escape,
// so no quote, bracket, comment marker or newline can ever reach the script.
const luaStr = (s: string) => `"${s.replace(/[^A-Za-z0-9 _.-]/g, (c) => `\\${c.charCodeAt(0).toString().padStart(3, "0")}`)}"`;
function lua(v: unknown): string {
  if (typeof v === "string") return luaStr(v);
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return `{${v.map(lua).join(",")}}`;
  if (v && typeof v === "object") {
    return `{${Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => {
      if (!/^[a-z][A-Za-z0-9]*$/.test(k)) throw new Error("bad key");
      return `${k}=${lua(x)}`;
    }).join(",")}}`;
  }
  throw new Error("bad value");
}

function inject(template: string, marker: string, varName: string, value: unknown) {
  const placeholder = `--[[${marker}]]`;
  const source = template.replace(placeholder, `${varName} = ${lua(value)}`);
  return { source, sha256: sha(source) };
}

export function buildDirectorScript(config: DirectorConfigInput) {
  return inject(DIRECTOR_TEMPLATE, "CONFIG", "CONFIG", DirectorConfig.parse(config));
}
export function buildNextScript(action: NextActionInput) {
  return inject(NEXT_TEMPLATE, "ACTION", "ACTION", NextAction.parse(action));
}

// Whole injected line must be made only of tokens our writer can emit.
const TOKEN = String.raw`(?:"(?:[A-Za-z0-9 _.-]|\\\d{3})*"|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|[a-z][A-Za-z0-9]*=|true|false|[{},]|\s)`;
const injectedLine = (v: string) => new RegExp(String.raw`^${v} = \{${TOKEN}*\}$`);

function matches(source: string, template: string, marker: string, varName: string): boolean {
  const lines = normalize(source).split("\n");
  const tLines = template.split("\n");
  const i = tLines.indexOf(`--[[${marker}]]`);
  if (i < 0 || lines.length !== tLines.length || !injectedLine(varName).test(lines[i])) return false;
  lines[i] = tLines[i];
  return lines.join("\n") === template;
}

/** Allowlist for execute_luau: only exact builder output passes. */
export function isAllowedLuau(source: string): boolean {
  return matches(source, DIRECTOR_TEMPLATE, "CONFIG", "CONFIG") || matches(source, NEXT_TEMPLATE, "ACTION", "ACTION");
}

const detail = z.string().max(80);
const base = { t: z.number().finite().min(0) };
export const DirectorLine = z.discriminatedUnion("type", [
  z.object({ type: z.literal("event"), ...base, kind: z.enum(MOMENT_SIGNALS), strength: z.number().min(0).max(1), detail }).strict(),
  z.object({
    type: z.literal("state"), ...base,
    pos: z.tuple([z.number(), z.number(), z.number()]),
    poi: z.array(z.object({ id: z.number().int(), kind: z.string().max(16), dist: z.number().int().min(0), name: z.string().max(24) }).strict()).max(5),
    actions: z.array(z.string().max(40)).max(3),
  }).strict(),
  z.object({ type: z.literal("done"), ...base, reason: z.string().max(20) }).strict(),
]);
export type DirectorEvent = z.infer<typeof DirectorLine>;

export function parseDirectorLine(line: string): DirectorEvent | null {
  if (!line.startsWith(EVENT_PREFIX) || Buffer.byteLength(line, "utf8") > 2048) return null;
  try {
    const r = DirectorLine.safeParse(JSON.parse(line.slice(EVENT_PREFIX.length)));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

export { scanForbidden, FORBIDDEN_TOKENS } from "./forbidden";
