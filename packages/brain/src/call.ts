import type { z } from "zod";
import { BrainError, type BrainConfig, type Usage } from "./types";

export const DEFAULT_MODEL = "claude-opus-5-5";
/** Steers the recording: many small text-only calls, so the small model. Also judges the story drafts. */
export const DIRECTOR_MODEL = "claude-haiku-5-5";
/** Writes the stories and captions: a plan's AI budget is about $0.08 per video (plans.ts AI_CAPS_USD), Opus costs about $0.25 for one story. */
export const WRITER_MODEL = "claude-sonnet-5-6";
export type Effort = "low" | "medium" | "high";

// USD per million tokens: input, output, cache read, cache write for 5 minutes (1.25x input). An hour costs 2x input.
const PRICES: Record<string, [number, number, number, number]> = {
  [DEFAULT_MODEL]: [4, 20, 0.2, 5],
  [WRITER_MODEL]: [2, 10, 0.1, 2.5],
  [DIRECTOR_MODEL]: [0.1, 0.5, 0.01, 0.125],
};
/** Haiku 5.5 charges 5x for a whole request whose prompt is over 100,000 tokens. */
const HAIKU_LONG: [number, number, number, number] = [0.5, 2.5, 0.05, 0.625];
export function costUsd(u: Pick<Usage, "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens"> & { cacheWrite1hTokens?: number }, model = DEFAULT_MODEL): number {
  const long = model === DIRECTOR_MODEL && u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens > 100_000;
  const [i, o, r, w] = long ? HAIKU_LONG : PRICES[model] ?? PRICES[DEFAULT_MODEL]!;
  const hour = u.cacheWrite1hTokens ?? 0;
  return (u.inputTokens * i + u.outputTokens * o + u.cacheReadTokens * r + (u.cacheWriteTokens - hour) * w + hour * 2 * i) / 1e6;
}

export const str = { type: "string" };
export const strArr = { type: "array", items: str };
export const obj = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: "object", properties, required, additionalProperties: false,
});

export type CallOpts<T> = {
  name: string;
  /** Each block ends in a cache breakpoint, so keep every block byte-stable. */
  system: string | string[];
  /** The user turn (string or content blocks), or the whole conversation for a rewrite. */
  content?: unknown;
  messages?: { role: "user" | "assistant"; content: unknown }[];
  jsonSchema: Record<string, unknown>;
  schema: z.ZodType<T>;
  maxTokens: number;
  effort?: Effort;
  model?: string;
  timeoutMs?: number;
  /** "1h": the system blocks stay cached between the videos of a batch, minutes apart. */
  systemTtl?: "1h";
};

export async function call<T>(cfg: BrainConfig, o: CallOpts<T>): Promise<T> {
  const messages = o.messages ? [...o.messages] : [{ role: "user" as "user" | "assistant", content: o.content }];
  const model = o.model ?? cfg.model ?? DEFAULT_MODEL;
  const until = o.timeoutMs === undefined ? undefined : Date.now() + o.timeoutMs;
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    if (cfg.budget && cfg.budget.leftUsd <= 0) throw new BrainError("budget", `${o.name}: AI budget used up`);
    let res: any;
    try {
      res = await cfg.client.messages.create({
        model,
        max_tokens: o.maxTokens,
        system: [o.system].flat().map((text) => ({ type: "text", text, cache_control: { type: "ephemeral", ...(o.systemTtl ? { ttl: o.systemTtl } : {}) } })),
        messages,
        output_config: { effort: o.effort ?? "medium", format: { type: "json_schema", schema: o.jsonSchema } },
      }, until === undefined ? undefined : { timeout: Math.max(1000, until - Date.now()), maxRetries: 0 });
    } catch (err: any) {
      if (err instanceof BrainError) throw err;
      throw new BrainError(err?.status === 429 ? "rate_limit" : "api", String(err?.message ?? err), err);
    }
    const inputTokens = res.usage?.input_tokens ?? 0;
    const outputTokens = res.usage?.output_tokens ?? 0;
    const cacheReadTokens = res.usage?.cache_read_input_tokens ?? 0;
    const cacheWriteTokens = res.usage?.cache_creation_input_tokens ?? 0;
    const cacheWrite1hTokens = res.usage?.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    const cost = costUsd({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, cacheWrite1hTokens }, model);
    if (cfg.budget) cfg.budget.leftUsd -= cost;
    cfg.onUsage?.({ call: o.name, model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, costUsd: cost });
    if (res.stop_reason === "refusal") throw new BrainError("refusal", `${o.name}: model refused`);
    if (res.stop_reason === "max_tokens") throw new BrainError("truncated", `${o.name}: hit max_tokens`);
    const text: string = (res.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
    try {
      const parsed = o.schema.safeParse(JSON.parse(text));
      if (parsed.success) return parsed.data;
      lastError = parsed.error.message;
    } catch (e: any) {
      lastError = `Not valid JSON: ${e?.message}`;
    }
    messages.push(
      { role: "assistant", content: text || "(empty)" },
      { role: "user", content: `Your JSON failed validation:\n${lastError}\nReturn the corrected JSON only.` },
    );
  }
  throw new BrainError("invalid", `${o.name}: invalid output after repair: ${lastError}`);
}
