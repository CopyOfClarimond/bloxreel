"use server";

import { z } from "zod";

const reason = z.enum(["busy", "expensive", "views", "feature", "other"]);

const cancelSchema = z.object({
  reason: reason.optional(),
  note: z.string().max(300).optional(),
});
const pauseSchema = z.object({ months: z.union([z.literal(1), z.literal(2), z.literal(3)]) });
const planSchema = z.object({ plan: z.enum(["cheap", "pro"]) });
const packSchema = z.object({ packId: z.enum(["pack10", "pack30", "pack90"]) });

type Result = { ok: true } | { ok: false; error: string };
const bad: Result = { ok: false, error: "Invalid request" };

// Paddle subscription update/pause/cancel in the billing step
export async function cancelPlan(input: unknown): Promise<Result> {
  return cancelSchema.safeParse(input).success ? { ok: true } : bad;
}
export async function pausePlan(input: unknown): Promise<Result> {
  return pauseSchema.safeParse(input).success ? { ok: true } : bad;
}
export async function changePlan(input: unknown): Promise<Result> {
  return planSchema.safeParse(input).success ? { ok: true } : bad;
}
export async function buyPack(input: unknown): Promise<Result> {
  return packSchema.safeParse(input).success ? { ok: true } : bad;
}
export async function sendFeedback(input: unknown): Promise<Result> {
  return cancelSchema.safeParse(input).success ? { ok: true } : bad;
}
