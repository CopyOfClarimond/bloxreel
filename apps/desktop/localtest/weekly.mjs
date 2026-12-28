// npm run weekly -- <week.json>: makes a week of videos from recordings on this computer (see batch.ts).
import { fileURLToPath } from "node:url";
import { buildBatch } from "./build.mjs";

await buildBatch();
const { main } = await import("./dist/batch.mjs");
process.exitCode = await main(process.argv.slice(2), fileURLToPath(new URL("../../../", import.meta.url)));
