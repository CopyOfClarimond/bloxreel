import { invoke } from "@tauri-apps/api/core";

/** Device-token call. Rust holds the token and only allows the routes in docs/desktop-api.md. */
export const call = <T = unknown>(path: string, body?: unknown) => invoke<T>("api_call", { path, body: body ?? null });

export const errText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : "Something went wrong");
export const isSignedOut = (e: unknown) => errText(e) === "signed_out";
