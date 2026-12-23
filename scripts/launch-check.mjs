// Offline check of apps/web/.env.local before launch. Never prints a value, part of one, or its length.
// Usage: node scripts/launch-check.mjs            (--selftest checks this script; reads only .env.example)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const url = (v) => { try { return new URL(v); } catch { return null; } };
const https = (v) => url(v)?.protocol === "https:";
const starts = (...p) => (v) => p.some((x) => v.startsWith(x));
const at = (v) => v.includes("@");
const any = () => true;
const pair = (other) => (v, e) => Boolean(e[other]);
const sentry = (v) => https(v) && [".ingest.sentry.io", ".ingest.us.sentry.io"].some((s) => url(v).hostname.endsWith(s));
const endpoint = (e) => Boolean(e.STORAGE_S3_ENDPOINT);

const PRICES = ["CHEAP_MONTHLY", "CHEAP_YEARLY", "PRO_MONTHLY", "PRO_YEARLY", "STUDIO_MONTHLY", "STUDIO_YEARLY", "PACK10", "PACK30", "PACK90"].map((n) => `PADDLE_PRICE_${n}`);
const priceOk = (name) => (v, e) => v.startsWith("pri_") && !PRICES.some((p) => p !== name && e[p] === v);

// [name, level, ok(value, env), hint, offWithout, shownWhen(env)]
const TABLE = [
  ["NEXT_PUBLIC_SITE_URL", "must", (v) => https(v) && !["localhost", "127.0.0.1"].includes(url(v).hostname) && v.toLowerCase() === url(v).origin, "https://yourdomain.com, no slash or path at the end", "Live build stops; links and sign-in return"],
  ["NEXT_PUBLIC_SUPABASE_URL", "must", (v) => https(v) && url(v).pathname === "/", "https project URL with no path", "Live build stops"],
  ["NEXT_PUBLIC_SUPABASE_ANON_KEY", "must", starts("sb_publishable_", "eyJ"), "the publishable key", "Live build stops"],
  ["SUPABASE_SERVICE_ROLE_KEY", "must", (v, e) => starts("sb_secret_", "eyJ")(v) && v !== e.NEXT_PUBLIC_SUPABASE_ANON_KEY, "the secret key, not the publishable one", "Build stops; all jobs"],
  ["HASH_PEPPER", "must", (v) => v.length >= 32, "may already be on Vercel; never make a new one if so", "Build stops"],
  ["TRIGGER_SECRET_KEY", "must", starts("tr_prod_"), "the Production secret key (tr_prod_)", "Build stops; background jobs"],
  ["TRIGGER_PROJECT_REF", "must", (v) => v.startsWith("proj_") && v !== "proj_placeholder", "the real proj_ ref", "Jobs cannot be deployed"],
  ["R2_ACCESS_KEY_ID", "must", any, "storage access key id", "Uploads"],
  ["R2_SECRET_ACCESS_KEY", "must", any, "storage secret key", "Uploads"],
  ["R2_BUCKET", "must", any, "bucket name (videos)", "Uploads"],
  ["STORAGE_S3_ENDPOINT", "must", https, "https S3 endpoint, or set R2_ACCOUNT_ID instead", "Uploads", (e) => endpoint(e) || !e.R2_ACCOUNT_ID],
  ["R2_ACCOUNT_ID", "must", (v, e) => !endpoint(e), "set only one of this and STORAGE_S3_ENDPOINT (the endpoint wins)", "Uploads", (e) => Boolean(e.R2_ACCOUNT_ID)],
  ["STORAGE_S3_REGION", "must", any, "the S3 region", "Uploads", endpoint],
  ["RESEND_API_KEY", "must", starts("re_"), "Resend key (re_)", "App emails (sign-in codes need Supabase SMTP too)"],
  ["EMAIL_FROM", "must", (v) => at(v) && !v.includes("@resend.dev"), "an address on your own domain", "App emails"],
  ["COMPANY_NAME", "must", any, "registered company name", "Legal details"],
  ["COMPANY_ADDRESS", "must", any, "company postal address", "Legal details; marketing mail needs the address"],
  ["SUPPORT_EMAIL", "must", at, "an email address", "Legal details"],
  ["PADDLE_API_KEY", "must", starts("pdl_live_"), "live key (pdl_live_); pdl_sdbx_ is sandbox, anything else is unknown", "All payments"],
  ["PADDLE_ENV", "must", (v) => v === "production", "exactly: production", "Falls back to sandbox"],
  ["NEXT_PUBLIC_PADDLE_CLIENT_TOKEN", "must", starts("live_"), "live client token (live_), not test_", "Checkout"],
  ["PADDLE_WEBHOOK_SECRET", "must", any, "secret of the live notification destination", "Paid users get no videos"],
  ...PRICES.map((n) => [n, "must", priceOk(n), "a pri_ id, different from the other prices", "That plan or pack"]),
  ["ANTHROPIC_API_KEY", "must", starts("sk-ant-"), "Anthropic key (sk-ant-)", "AI stories; plain edits only"],
  ["ZERNIO_API_KEY", "must", starts("sk_"), "Zernio key (sk_)", "Connecting and posting"],
  ["ZERNIO_WEBHOOK_SECRET", "should", any, "agent makes it in step 6", "Lost logins are not noticed early"],
  ["ELEVENLABS_API_KEY", "should", pair("ELEVENLABS_VOICE_ID"), "set both ElevenLabs values", "videos have no voice"],
  ["ELEVENLABS_VOICE_ID", "should", pair("ELEVENLABS_API_KEY"), "set both ElevenLabs values", "videos have no voice"],
  ["HIGGSFIELD_KEY", "should", pair("HIGGSFIELD_SECRET"), "set both Higgsfield values", "Pro and Studio cannot be bought"],
  ["HIGGSFIELD_SECRET", "should", pair("HIGGSFIELD_KEY"), "set both Higgsfield values", "Pro and Studio cannot be bought"],
  ["OPS_EMAILS", "should", (v) => v.split(",").every(at), "emails, comma separated", "Spend alert mails"],
  ["SENTRY_DSN", "should", sentry, "https DSN at .ingest.sentry.io or .ingest.us.sentry.io (CSP blocks other regions)", "Error alerts"],
  ["NEXT_PUBLIC_SENTRY_DSN", "should", sentry, "https DSN at .ingest.sentry.io or .ingest.us.sentry.io (CSP blocks other regions)", "Error alerts"],
  ["UPSTASH_REDIS_REST_URL", "should", (v, e) => https(v) && Boolean(e.UPSTASH_REDIS_REST_TOKEN), "https URL, set together with the token", "Falls back to database limits"],
  ["UPSTASH_REDIS_REST_TOKEN", "should", pair("UPSTASH_REDIS_REST_URL"), "set together with the URL", "Falls back to database limits"],
  ["NEXT_PUBLIC_TURNSTILE_SITE_KEY", "should", pair("TURNSTILE_SECRET"), "set both; the secret goes into Supabase Auth", "Bot check"],
  ["TURNSTILE_SECRET", "should", pair("NEXT_PUBLIC_TURNSTILE_SITE_KEY"), "set both; the secret goes into Supabase Auth", "Bot check"],
  ["NEXT_PUBLIC_POSTHOG_KEY", "optional", starts("phc_"), "phc_ key; EU project also needs NEXT_PUBLIC_POSTHOG_HOST", "Analytics"],
  ["NEXT_PUBLIC_GOOGLE_CLIENT_ID", "optional", (v) => v.endsWith(".apps.googleusercontent.com"), "also set ID and secret in Supabase", "Google button"],
  ["DESKTOP_DOWNLOAD_URL", "optional", https, "https link to the installer", "Uses the GitHub release link"],
];

export function check(env) {
  return TABLE.filter(([, , , , , when]) => !when || when(env)).map(([name, level, ok, hint, offWithout]) => {
    const v = (env[name] ?? "").trim();
    const state = !v ? "missing" : ok(v, env) ? "present" : "looks wrong";
    const warn = name === "NEXT_PUBLIC_SITE_URL" && state === "present" && url(v).hostname.endsWith(".vercel.app");
    return { name, level, state, hint, offWithout, ...(warn && { warning: "a .vercel.app address: fine to open on, move to your domain later" }) };
  });
}

const badMusts = (rows) => rows.filter((r) => r.level === "must" && r.state !== "present").length;

function report(env) {
  const rows = check(env);
  const out = [];
  for (const level of ["must", "should", "optional"]) {
    out.push("", `${level.toUpperCase()}`);
    for (const r of rows.filter((x) => x.level === level)) {
      let line = `  ${r.name}: ${r.state}`;
      if (r.state !== "present") line += ` (${r.hint}) - off without it: ${r.offWithout}`;
      if (r.warning) line += ` - warning: ${r.warning}`;
      out.push(line);
    }
  }
  out.push(
    "",
    "Note: cannot tell live from sandbox price ids, confirm in Paddle.",
    "Check by hand:",
    "  1. What is actually on Vercel and Trigger.dev",
    "  2. The GitHub variable BLOXREEL_API",
    "  3. Supabase dashboard settings",
    "  4. Applied migrations",
    "",
  );
  const n = badMusts(rows);
  out.push(n ? `NOT READY: ${n} must-have keys` : "READY");
  return out.join("\n");
}

function selftest() {
  const example = readFileSync(new URL("../apps/web/.env.example", import.meta.url), "utf8");
  for (const [name] of TABLE) assert.match(example, new RegExp(`^${name}=`, "m"), `${name} is not in .env.example`);

  const f = (prefix, n = "") => `${prefix}FAKEVALUE${n}`;
  const good = {
    NEXT_PUBLIC_SITE_URL: "https://fakevalue.example",
    NEXT_PUBLIC_SUPABASE_URL: "https://fakevalue.supabase.example",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: f("sb_publishable_"),
    SUPABASE_SERVICE_ROLE_KEY: f("sb_secret_"),
    HASH_PEPPER: f("", "0123456789012345678901234567890123456789"),
    TRIGGER_SECRET_KEY: f("tr_prod_"),
    TRIGGER_PROJECT_REF: f("proj_"),
    R2_ACCESS_KEY_ID: f("", 1), R2_SECRET_ACCESS_KEY: f("", 2), R2_BUCKET: f("", 3),
    STORAGE_S3_ENDPOINT: "https://fakevalue.storage.example/s3", STORAGE_S3_REGION: f("", 4),
    RESEND_API_KEY: f("re_"), EMAIL_FROM: "fakevalue@fakevalue.example",
    COMPANY_NAME: f("", 5), COMPANY_ADDRESS: f("", 6), SUPPORT_EMAIL: "fakevalue@fakevalue.example",
    PADDLE_API_KEY: f("pdl_live_"), PADDLE_ENV: "production",
    NEXT_PUBLIC_PADDLE_CLIENT_TOKEN: f("live_"), PADDLE_WEBHOOK_SECRET: f("", 7),
    ...Object.fromEntries(PRICES.map((p, i) => [p, f("pri_", i)])),
    ANTHROPIC_API_KEY: f("sk-ant-"), ZERNIO_API_KEY: f("sk_"),
  };
  const state = (env, name) => check(env).find((r) => r.name === name)?.state;
  assert.equal(badMusts(check(good)), 0, "a good env has a wrong or missing must");
  assert.equal(state({ ...good, PADDLE_API_KEY: f("pdl_sdbx_") }, "PADDLE_API_KEY"), "looks wrong");
  assert.equal(state({ ...good, NEXT_PUBLIC_SITE_URL: "http://localhost:3100" }, "NEXT_PUBLIC_SITE_URL"), "looks wrong");
  assert.equal(state({ ...good, TRIGGER_SECRET_KEY: f("tr_dev_") }, "TRIGGER_SECRET_KEY"), "looks wrong");
  assert.equal(state({ ...good, R2_ACCOUNT_ID: f("", 8) }, "R2_ACCOUNT_ID"), "looks wrong");
  assert.equal(state({ ...good, PADDLE_PRICE_PACK10: good.PADDLE_PRICE_PACK30 }, "PADDLE_PRICE_PACK10"), "looks wrong");
  const vercel = { ...good, NEXT_PUBLIC_SITE_URL: "https://fakevalue.vercel.app" };
  assert.equal(state(vercel, "NEXT_PUBLIC_SITE_URL"), "present");
  assert.ok(check(vercel)[0].warning);
  assert.ok(report({}).includes("NOT READY"));
  for (const env of [good, vercel, { ...good, PADDLE_API_KEY: f("pdl_sdbx_"), TRIGGER_SECRET_KEY: f("tr_dev_") }]) {
    const text = report(env);
    for (const [name, v] of Object.entries(env)) if (name !== "PADDLE_ENV") assert.ok(!text.includes(v), `${name} value printed`);
  }
  console.log("selftest ok");
}

if (process.argv.includes("--selftest")) selftest();
else {
  let env;
  try {
    env = parseEnv(readFileSync(new URL("../apps/web/.env.local", import.meta.url), "utf8").replace(/^\uFEFF/, ""));
  } catch {
    console.log("Cannot read apps/web/.env.local");
    process.exit(1);
  }
  console.log(report(env));
  process.exitCode = badMusts(check(env)) ? 1 : 0;
}
