// Bundles the local test server into one file, so it starts at once and the test zip needs no server source.
import { build } from "esbuild"; // comes with vite
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const bundle = (name) => build({
  entryPoints: [here(`./${name}.ts`)], outfile: here(`./dist/${name}.mjs`),
  bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "warning",
});
export const buildServer = () => bundle("server");
export const buildBatch = () => bundle("batch");
