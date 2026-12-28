/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ games: 0, ok: true, plan: undefined as string | undefined, writes: [] as any[], rpc: [] as any[], rpcError: null as null | { message: string }, rpcData: undefined as unknown, read: vi.fn(async (..._a: unknown[]): Promise<unknown> => null) }));
vi.mock("@/lib/ratelimit", () => ({ limit: async () => ({ ok: h.ok, retryAfterS: 1 }) }));
vi.mock("@/lib/server/hooks", () => ({ runReadWish: h.read }));
vi.mock("@/lib/server/r2", () => ({ signedGetUrl: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u" } } }) } }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({
    from: (t: string) => {
      const q: any = {
        select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q, maybeSingle: async () => ({ data: t === "subscriptions" ? { plan: h.plan } : { profile: {} }, error: null }),
        update: (x: any) => { h.writes.push([t, x]); return q; }, upsert: (x: any) => { h.writes.push([t, x]); return q; },
        then: (r: any) => Promise.resolve({ count: h.games, data: [], error: null }).then(r),
      };
      return q;
    },
    rpc: async (name: string, a: any) => { h.rpc.push([name, a]); return { data: h.rpcError ? null : (h.rpcData ?? "new-id"), error: h.rpcError }; },
  }),
}));
import { addGameAction, saveSettingsAction } from "./server";

const gameId = "11111111-1111-4111-8111-111111111111";
const content = { music: "hype", captionStyle: "bold", introTemplate: false, avoid: "" };
const save = (c: unknown) => saveSettingsAction({ gameId, settings: { content: c } });
const get = vi.fn();
beforeEach(() => { Object.assign(h, { games: 0, ok: true, plan: undefined, writes: [], rpc: [], rpcError: null }); get.mockReset(); vi.stubGlobal("fetch", get); });

it("content settings are the known fields only, not a place to store anything", async () => {
  expect(await save({ ...content, avoid: "x".repeat(5000) })).toMatchObject({ ok: false });
  expect(h.writes).toEqual([]);
  expect(await save({ ...content, junk: "x".repeat(5000) })).toEqual({ ok: true });
  expect(h.writes.find(([t]) => t === "games")[1]).toEqual({ profile: { contentSettings: content } });
});
it("an idea is Studio only, read once on save, and only what was read reaches the planner", async () => {
  h.read.mockClear();
  const idea = { ...content, ownIdea: "show the golden pet" };
  h.plan = "pro";
  expect(await save(idea)).toMatchObject({ ok: false, error: expect.stringMatching(/Studio/) });
  expect(h.read).not.toHaveBeenCalled();
  h.plan = "studio";
  h.read.mockResolvedValueOnce({ ok: false, why: "off_topic", tweaks: {}, wishes: [] });
  expect(await save(idea)).toMatchObject({ ok: false });
  expect(h.writes.filter(([t]) => t === "games")).toEqual([]);
  h.read.mockResolvedValueOnce({ ok: true, why: "fine", tweaks: {}, wishes: ["Show the golden pet."] });
  expect(await save({ ...idea, ownIdeaPrefs: { wishes: ["typed by the client"] } })).toEqual({ ok: true });
  expect(h.writes.find(([t]) => t === "games")[1].profile.contentSettings.ownIdeaPrefs).toEqual({ tweaks: {}, wishes: ["Show the golden pet."] });
});
it("no write and no call to Roblox past the limits", async () => {
  for (const [plan, max] of [[undefined, 1], ["cheap", 2], ["pro", 3], ["studio", 500]] as const) {
    Object.assign(h, { plan, games: max });
    expect(await addGameAction({ name: "G", placeId: "1" })).toMatchObject({ ok: false, error: expect.stringMatching(max === 1 ? /1 game/ : `${max} games`) });
  }
  h.games = 0;
  h.ok = false;
  expect(await addGameAction({ name: "G", placeId: "1" })).toMatchObject({ ok: false });
  expect(await save(content)).toMatchObject({ ok: false });
  expect(get).not.toHaveBeenCalled();
  expect(h.writes).toEqual([]);
});
it("a game within the plan is added in one database step; the last place can still be gone by then", async () => {
  get.mockResolvedValue(new Response(JSON.stringify({ universeId: 9 })));
  Object.assign(h, { plan: "pro", games: 2 });
  expect(await addGameAction({ name: "G", placeId: "7", timezone: "Europe/Berlin" })).toEqual({ ok: true, id: "new-id" });
  expect(h.rpc).toEqual([["add_game", { p_user: "u", p_universe: 9, p_place: 7, p_name: "G", p_timezone: "Europe/Berlin", p_max: 3 }]]);
  get.mockResolvedValue(new Response(JSON.stringify({ universeId: 9 })));
  h.rpcError = { message: "game_limit" };
  expect(await addGameAction({ name: "G", placeId: "7" })).toMatchObject({ ok: false, error: expect.stringMatching(/Upgrade/) });
});
it("only Studio can send a game to account set 2", async () => {
  const set2 = () => saveSettingsAction({ gameId, settings: { socialSet: 2 } });
  h.plan = "pro";
  expect(await set2()).toMatchObject({ ok: false });
  expect(h.writes).toEqual([]);
  h.plan = "studio";
  expect(await set2()).toEqual({ ok: true });
  expect(h.writes[0]).toMatchObject(["game_post_settings", { social_set: 2 }]);
});
it("posts a day stop at what the plan has", async () => {
  const perDay = (n: number) => saveSettingsAction({ gameId, settings: { perDay: n } });
  for (const [plan, max] of [["cheap", 1], ["pro", 2], ["studio", 3]] as const) {
    h.plan = plan;
    expect(await perDay(max)).toEqual({ ok: true });
    if (max < 3) expect(await perDay(max + 1)).toMatchObject({ ok: false, error: expect.stringMatching(`up to ${max} video`) });
  }
  expect(h.writes).toHaveLength(3);
});

it("says when another account set turns scheduled posts into drafts", async () => {
  h.plan = "studio";
  h.rpcData = 1;
  expect(await saveSettingsAction({ gameId, settings: { socialSet: 2 } })).toEqual({ ok: true, notice: "1 scheduled post is now a draft, because set 2 has no account for that platform." });
  h.rpc = [];
  h.rpcData = 0;
  // The same set again still asks: posts hidden by an earlier switch get another try.
  expect(await saveSettingsAction({ gameId, settings: { socialSet: 1 } })).toEqual({ ok: true });
  expect(h.rpc).toHaveLength(1);
  h.rpcData = undefined;
});
