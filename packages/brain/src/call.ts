import type { z } from "zod";
import { BrainError, type BrainConfig, type Usage } from "./types";

export const DEFAULT_MODEL = "claude-opus-5-5";
export type Effort = "low" | "medium" | "high";

// USD per token: $4 in, $20 out, cache read $0.20, cache write 1.25x input.
export function costUsd(u: Pick<Usage, "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens">): number {
  return (u.inputTokens * 4 + u.outputTokens * 20 + u.cacheReadTokens * 0.2 + u.cacheWriteTokens * 5) / 1e6;
}

export type CallOpts<T> = {
  name: string;
  system: string;
  content: unknown; // string or content blocks for the user turn
  jsonSchema: Record<string, unknown>;
  schema: z.ZodType<T>;
  maxTokens: number;
  effort?: Effort;
};

export async function call<T>(cfg: BrainConfig, o: CallOpts<T>): Promise<T> {
  const messages: { role: "user" | "assistant"; content: unknown }[] = [{ role: "user", content: o.content }];
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: any;
    try {
      res = await cfg.client.messages.create({
        model: cfg.model ?? DEFAULT_MODEL,
        max_tokens: o.maxTokens,
        system: [{ type: "text", text: o.system, cache_control: { type: "ephemeral" } }],
        messages,
        output_config: { effort: o.effort ?? "medium", format: { type: "json_schema", schema: o.jsonSchema } },
      });
    } catch (err: any) {
      if (err instanceof BrainError) throw err;
      throw new BrainError(err?.status === 429 ? "rate_limit" : "api", String(err?.message ?? err), err);
    }
    const inputTokens = res.usage?.input_tokens ?? 0;
    const outputTokens = res.usage?.output_tokens ?? 0;
    const cacheReadTokens = res.usage?.cache_read_input_tokens ?? 0;
    const cacheWriteTokens = res.usage?.cache_creation_input_tokens ?? 0;
    cfg.onUsage?.({
      call: o.name, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens,
      costUsd: costUsd({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens }),
    });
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
      { role: "assistant", content: text },
      { role: "user", content: `Your JSON failed validation:\n${lastError}\nReturn the corrected JSON only.` },
    );
  }
  throw new BrainError("invalid", `${o.name}: invalid output after repair: ${lastError}`);
}
