import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const env = vi.hoisted(() => ({ v: {} as Record<string, string | undefined> }));
const capture = vi.hoisted(() => vi.fn());
vi.mock("@/lib/env", () => ({ serverEnv: () => env.v }));
vi.mock("@sentry/nextjs", () => ({ captureMessage: capture }));
import { planBlocked, proBlocked } from "./pro";

it("blocks Pro only when payments are live and a Higgsfield key is missing, and reports it", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  env.v = { PADDLE_ENV: "sandbox" };
  expect(proBlocked()).toBe(false);
  env.v = { PADDLE_ENV: "production", HIGGSFIELD_KEY: "k", HIGGSFIELD_SECRET: "s" };
  expect(proBlocked()).toBe(false);
  expect(capture).not.toHaveBeenCalled();
  env.v = { PADDLE_ENV: "production", HIGGSFIELD_KEY: "k" };
  expect(proBlocked()).toBe(true);
  expect(capture).toHaveBeenCalledOnce();
  expect([planBlocked("cheap"), planBlocked("pro"), planBlocked("studio")]).toEqual([false, true, true]); // both sell AI intros
});
