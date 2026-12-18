import { invoke } from "@tauri-apps/api/core";
import { friendlyError, rawError } from "./studio";

/** Device-token call. Rust holds the token and only allows the routes in docs/desktop-api.md. */
export const call = <T = unknown>(path: string, body?: unknown) => invoke<T>("api_call", { path, body: body ?? null });

/** Plain sentence for the UI; the raw error goes to work/bloxreel.log. */
export const errText = (e: unknown) => {
  const r = rawError(e);
  if (r && r !== "signed_out") void invoke("log_error", { msg: r }).catch(() => {});
  return friendlyError(e);
};
export const isSignedOut = (e: unknown) => rawError(e) === "signed_out";
