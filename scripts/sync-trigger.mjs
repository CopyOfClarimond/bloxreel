// Sends the background-job keys in apps/web/.env.local to Trigger.dev production. Values are never printed.
// Usage: node scripts/sync-trigger.mjs [--dry] [--env path]      (--dry prints the names, contacts nothing)
import { readFileSync } from "node:fs";
import { parseArgs, parseEnv } from "node:util";

const NAMES = [
  "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SITE_URL",
  "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_ACCOUNT_ID", "STORAGE_S3_ENDPOINT", "STORAGE_S3_REGION",
  "RESEND_API_KEY", "EMAIL_FROM", "ZERNIO_API_KEY", "ANTHROPIC_API_KEY", "HIGGSFIELD_KEY", "HIGGSFIELD_SECRET",
  "COMPANY_NAME", "COMPANY_ADDRESS", "OPS_EMAILS", "AI_DAILY_ALERT_USD", "PADDLE_API_KEY", "PADDLE_ENV",
];

function fail(message) {
  console.log(message);
  process.exit(1);
}

let args, env;
try {
  args = parseArgs({ options: { dry: { type: "boolean" }, env: { type: "string" } } }).values;
} catch {
  fail("Usage: node scripts/sync-trigger.mjs [--dry] [--env path]");
}
try {
  const file = args.env ?? new URL("../apps/web/.env.local", import.meta.url);
  env = parseEnv(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
} catch {
  fail("Cannot read the env file.");
}

const variables = Object.fromEntries(NAMES.filter((n) => env[n]?.trim()).map((n) => [n, env[n].trim()]));
// Storage needs R2_ACCOUNT_ID or the S3 endpoint + region, not both.
const unused = variables.STORAGE_S3_ENDPOINT ? ["R2_ACCOUNT_ID"] : variables.R2_ACCOUNT_ID ? ["STORAGE_S3_ENDPOINT", "STORAGE_S3_REGION"] : [];
const missing = NAMES.filter((n) => !(n in variables) && !unused.includes(n));

console.log(`${args.dry ? "Would send" : "Sending"}: ${Object.keys(variables).join(", ") || "nothing"}`);
console.log(`Missing: ${missing.join(", ") || "none"}`);
if (args.dry) process.exit(0);

const ref = env.TRIGGER_PROJECT_REF?.trim() ?? "";
const key = env.TRIGGER_SECRET_KEY?.trim() ?? "";
if (!ref.startsWith("proj_")) fail("Failed: TRIGGER_PROJECT_REF (proj_...) is not in the env file.");
if (!key.startsWith("tr_prod_")) fail("Failed: TRIGGER_SECRET_KEY must be the production key (tr_prod_...).");
if (!Object.keys(variables).length) fail("Failed: nothing to send.");

try {
  const { configure, envvars } = await import("@trigger.dev/sdk");
  configure({ accessToken: key });
  await envvars.upload(ref, "prod", { variables, override: true });
} catch (error) {
  // Only the status number: the error text could carry a value.
  fail(`Failed: Trigger.dev refused the upload${error?.status ? ` (HTTP ${Number(error.status)})` : ""}.`);
}
console.log(`Sent ${Object.keys(variables).length} to Trigger.dev production.`);
