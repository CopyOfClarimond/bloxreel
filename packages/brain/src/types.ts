import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { MomentSignal } from "@bloxreel/shared";

/** Minimal shape of the Anthropic client we use. The real `Anthropic` instance is assignable to it. */
export type BrainClient = { messages: { create(params: any, opts?: { timeout?: number; maxRetries?: number }): Promise<any> } };

/** Timeout is for one call; story calls bring their own, shorter one. */
export const anthropicClient = (apiKey: string): BrainClient => new Anthropic({ apiKey, timeout: 60_000, maxRetries: 1 });

export type BrainErrorKind = "refusal" | "truncated" | "invalid" | "rate_limit" | "api" | "budget";
export class BrainError extends Error {
  constructor(public kind: BrainErrorKind, message: string, public override cause?: unknown) {
    super(message);
    this.name = "BrainError";
  }
}

export type Usage = {
  call: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
};

export type BrainConfig = {
  client: BrainClient;
  model?: string;
  /** Counted down by every call; a call that starts at 0 or less throws BrainError("budget"). */
  budget?: { leftUsd: number };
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

/** A pattern measured on this game's posts, including where viewers left. */
export type Lesson = { text: string; evidence: string; weight: number };

export type StatFact = { name: string; from: string; to: string };

export type MomentCandidate = {
  id: string;
  clipId: string;
  startS: number;
  endS: number;
  signals: MomentSignal[];
  score?: number;
  /** "2.5s Wins: 0 -> 1; 4.0s pressed \"throw\"": seconds inside the clip. */
  note?: string;
};

export type DirectorActionKind = "walk_to" | "interact" | "press" | "tool" | "jump" | "camera" | "wait" | "stop";
export type DirectorAction =
  | { kind: "walk_to" | "interact" | "press"; target: string }
  | { kind: "tool" | "jump" | "stop" }
  | { kind: "camera"; style: "follow" | "orbit" | "closeup" | "wide" }
  | { kind: "wait"; seconds: number };

export type DirectorInput = {
  /** The plan the model wrote on the first call, sent back by the desktop: untrusted. */
  plan?: string;
  state: {
    position?: unknown;
    nearby: { name: string; kind: string; distance: number }[];
    buttons: string[];
    stats: { n: string; v: string }[];
    lastActions: string[];
    moments: number;
    elapsedS: number;
  };
};

export type CaptionSet = {
  youtube: { title: string; description: string };
  tiktok: { caption: string };
  instagram: { caption: string };
  hashtags: string[];
};
