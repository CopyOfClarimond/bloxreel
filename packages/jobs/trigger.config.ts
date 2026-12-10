import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  // Placeholder: set TRIGGER_PROJECT_REF (proj_...) in the environment.
  project: process.env.TRIGGER_PROJECT_REF ?? "proj_placeholder",
  dirs: ["./src/trigger"],
  maxDuration: 900,
  retries: {
    enabledInDev: false,
    default: { maxAttempts: 3, factor: 2, minTimeoutInMs: 1_000, maxTimeoutInMs: 60_000, randomize: true },
  },
});
