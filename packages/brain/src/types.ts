import { z } from "zod";
import type { MomentSignal } from "@bloxreel/shared";

/** Minimal shape of the Anthropic client we use. The real `Anthropic` instance is assignable to it. */
export type BrainClient = { messages: { create(params: any): Promise<any> } };

export type BrainErrorKind = "refusal" | "truncated" | "invalid" | "rate_limit" | "api";
export class BrainError extends Error {
  constructor(public kind: BrainErrorKind, message: string, public override cause?: unknown) {
    super(message);
    this.name = "BrainError";
  }
}

export type Usage = {
  call: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
};

export type BrainConfig = {
  client: BrainClient;
  model?: string;
  onUsage?: (u: Usage) => void;
  log?: (msg: string) => void;
};

export const GameProfileSchema = z.object({
  name: z.string(),
  genre: z.string(),
  description: z.string(),
  mechanics: z.array(z.string()),
  currencies: z.array(z.string()),
  rarityWords: z.array(z.string()),
  audienceAge: z.string().optional(),
});
export type GameProfile = z.infer<typeof GameProfileSchema>;

export type Lesson = { text: string; evidence: string; weight: number };

export type MomentCandidate = {
  id: string;
  clipId: string;
  startS: number;
  endS: number;
  signals: MomentSignal[];
  score?: number;
  note?: string;
};

export type DirectorActionKind = "walk_to" | "interact" | "jump" | "camera" | "wait" | "stop";
export type DirectorAction =
  | { kind: "walk_to"; target: string }
  | { kind: "interact"; target: string }
  | { kind: "jump" }
  | { kind: "camera"; style: "follow" | "orbit" | "closeup" }
  | { kind: "wait"; seconds: number }
  | { kind: "stop" };

export type CaptionSet = {
  youtube: { title: string; description: string };
  tiktok: { caption: string };
  instagram: { caption: string };
  hashtags: string[];
};
