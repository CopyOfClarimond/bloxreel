import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Recipe } from "@bloxreel/shared";

const h = vi.hoisted(() => ({ put: vi.fn(async () => undefined), rows: [] as Record<string, unknown>[], caught: vi.fn(), left: 0.2, freed: [] as number[] }));
vi.mock("server-only", () => ({}));
vi.mock("@sentry/nextjs", () => ({ captureException: h.caught, captureMessage: vi.fn() }));
vi.mock("./r2", () => ({ putObject: h.put, getObject: async () => Buffer.from("mp3") }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminSupabase: () => ({ rpc: async () => ({ data: h.left ? [{ hold_id: 5, left_usd: h.left }] : [], error: null }), from: () => ({ delete: () => ({ eq: async (_c: string, id: number) => { h.freed.push(id); return { error: null }; } }), insert: async (r: Record<string, unknown>) => { h.rows.push(r); return { error: null }; } }) }) }));
import { canSpeak, speak, timeLines, voiceFor } from "./voice";

const aligned = (text: string) => ({ characters: [...text], character_start_times_seconds: [...text].map((_, i) => i / 10), character_end_times_seconds: [...text].map((_, i) => (i + 1) / 10) });
const recipe = { style: "talk", voice: [{ text: "1/1,000 is" }, { text: "gold" }] } as unknown as Recipe;
const text = "1 in 1000 is gold";

beforeEach(() => { h.put.mockClear(); h.caught.mockClear(); h.rows = []; h.left = 0.2; h.freed = []; vi.stubEnv("ELEVENLABS_API_KEY", "secret-key"); vi.stubEnv("ELEVENLABS_VOICE_ID", "abcdefghij1234567890"); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("timeLines", () => {
  it("gives every word on screen its seconds, counted from its line", () => {
    const [a, b] = timeLines(["1/1,000 is", "gold"], aligned(text));
    expect(a!.words).toHaveLength(2);
    expect(a!.words[0]).toEqual({ from: 0, to: 0.9 }); // "1 in 1000"
    expect(a!.durS + b!.durS).toBeCloseTo(text.length / 10);
    expect(b!.words[0]!.from).toBeLessThan(0.1);
  });
  it("refuses times that belong to another text", () => expect(() => timeLines(["gold"], aligned("silver"))).toThrow());
});

describe("speak", () => {
  it("stores the sound, books the cost and never puts the key in the address", async () => {
    const f = vi.fn(async (_u: string, _o: RequestInit) => Response.json({ audio_base64: Buffer.from("mp3").toString("base64"), alignment: aligned(text) }));
    vi.stubGlobal("fetch", f);
    const got = await speak(recipe, "u1", "v1");
    expect(got!.spoken).toHaveLength(2);
    expect(h.freed).toEqual([5]);
    expect(f.mock.calls[0]![0]).not.toContain("secret-key");
    expect(h.put).toHaveBeenCalledWith(`u/u1/v/v1/voice/${got!.voiceId}.mp3`, expect.any(Buffer), "audio/mpeg");
    expect(h.rows[0]).toMatchObject({ user_id: "u1", video_id: "v1", provider: "elevenlabs" });
  });
  it("buys nothing when the budget is used up", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    h.left = 0;
    expect(await speak(recipe, "u1", "v1")).toBeNull();
    h.left = 0.0001;
    expect(await speak(recipe, "u1", "v1")).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
  it("a failing voice service means no voice, not a lost video", async () => {
    const f = vi.fn(async () => new Response("no", { status: 500 }));
    vi.stubGlobal("fetch", f);
    expect(await speak(recipe, "u1", "v1")).toBeNull();
    expect(f).toHaveBeenCalledTimes(2);
    expect(h.caught).toHaveBeenCalled();
  });
  it("needs both settings, and a voice id that is only an id", () => {
    expect(canSpeak()).toBe(true);
    vi.stubEnv("ELEVENLABS_VOICE_ID", "../../v1/user?x=1");
    expect(canSpeak()).toBe(false);
  });
});

it("voiceFor: only for a recipe that was spoken", async () => {
  expect(await voiceFor({}, "u", "v")).toBeUndefined();
  expect(await voiceFor({ voiceId: "a" }, "u", "v")).toBe(Buffer.from("mp3").toString("base64"));
});
