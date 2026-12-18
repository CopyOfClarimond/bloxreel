// Bundles the local test server into one file, so it starts at once and the test zip needs no server source.
import { build } from "esbuild"; // comes with vite
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
export const buildServer = () => build({
  entryPoints: [here("./server.ts")], outfile: here("./dist/server.mjs"),
  bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "warning",
});
