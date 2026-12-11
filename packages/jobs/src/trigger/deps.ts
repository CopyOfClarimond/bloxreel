import type { Deps } from "../deps";
import { realDeps } from "../deps.real";

let d: Deps | null = null;
/** Built on first use inside a run, so indexing a deploy never needs the service keys. */
export const deps = (): Deps => (d ??= realDeps());
