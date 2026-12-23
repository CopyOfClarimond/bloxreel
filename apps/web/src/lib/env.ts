import { z } from "zod";

// Empty strings (from a blank .env line) count as unset so defaults and optional checks work.
const opt = z.preprocess((v) => (v === "" ? undefined : v), z.string().optional());

const serverSchema = z.object({
  SUPABASE_SERVICE_ROLE_KEY: opt,
  // Same key under a name Vercel's Supabase integration doesn't manage (its own copy can be blank and locked).
  SUPABASE_ADMIN_KEY: opt,
  UPSTASH_REDIS_REST_URL: opt,
  UPSTASH_REDIS_REST_TOKEN: opt,
  TURNSTILE_SECRET: opt,
  SENTRY_DSN: opt,
  KILL_SWITCH: z.enum(["", "batches", "signups", "all"]).catch("").default(""),
  HASH_PEPPER: opt,
  PADDLE_API_KEY: opt,
  PADDLE_WEBHOOK_SECRET: opt,
  PADDLE_ENV: z.enum(["sandbox", "production"]).catch("sandbox"),
  PADDLE_PRICE_CHEAP_MONTHLY: opt,
  PADDLE_PRICE_CHEAP_YEARLY: opt,
  PADDLE_PRICE_PRO_MONTHLY: opt,
  PADDLE_PRICE_PRO_YEARLY: opt,
  PADDLE_PRICE_STUDIO_MONTHLY: opt,
  PADDLE_PRICE_STUDIO_YEARLY: opt,
  PADDLE_PRICE_PACK10: opt,
  PADDLE_PRICE_PACK30: opt,
  PADDLE_PRICE_PACK90: opt,
  R2_ACCOUNT_ID: opt,
  R2_ACCESS_KEY_ID: opt,
  R2_SECRET_ACCESS_KEY: opt,
  R2_BUCKET: opt,
  STORAGE_S3_ENDPOINT: opt,
  STORAGE_S3_REGION: opt,
  ELEVENLABS_API_KEY: opt,
  ELEVENLABS_VOICE_ID: opt,
  HIGGSFIELD_KEY: opt,
  HIGGSFIELD_SECRET: opt,
  ZERNIO_API_KEY: opt,
  ZERNIO_WEBHOOK_SECRET: opt,
});

const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: opt,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: opt,
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: opt,
  NEXT_PUBLIC_POSTHOG_KEY: opt,
  NEXT_PUBLIC_POSTHOG_HOST: opt.transform((v) => v ?? "https://us.i.posthog.com"),
  NEXT_PUBLIC_SENTRY_DSN: opt,
  NEXT_PUBLIC_SITE_URL: opt.transform((v) => v ?? "http://localhost:3100"),
});

// Each NEXT_PUBLIC_ var is written out in full: Next only inlines literal `process.env.NAME` reads into client code.
export const publicEnv = publicSchema.parse({
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
  NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,
  NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST,
  NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN,
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
});

export function serverEnv() {
  if (typeof window !== "undefined") throw new Error("serverEnv() is server-only");
  return serverSchema.parse(process.env);
}

// Server-only vars read as unset in the browser, so those flags are only true on the server.
const server = typeof window === "undefined" ? serverEnv() : null;

export const features = {
  supabase: !!(publicEnv.NEXT_PUBLIC_SUPABASE_URL && publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  upstash: !!(server?.UPSTASH_REDIS_REST_URL && server.UPSTASH_REDIS_REST_TOKEN),
  turnstile: !!publicEnv.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
  posthog: !!publicEnv.NEXT_PUBLIC_POSTHOG_KEY,
  sentry: !!(publicEnv.NEXT_PUBLIC_SENTRY_DSN || server?.SENTRY_DSN),
};

export const isDemo = !features.supabase;
