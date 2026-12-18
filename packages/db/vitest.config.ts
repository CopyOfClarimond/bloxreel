import { defineConfig } from "vitest/config";

// Every test boots its own Postgres (PGlite): the 5 s default fails on a busy machine, and one worker per core runs out of memory and crashes.
export default defineConfig({ test: { testTimeout: 60_000, hookTimeout: 60_000, minWorkers: 1, maxWorkers: 2 } });
