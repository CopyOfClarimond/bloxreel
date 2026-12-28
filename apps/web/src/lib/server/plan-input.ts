import "server-only";
import * as Sentry from "@sentry/nextjs";
import { IdeaSchema, isPlanId, mergePrefs, PLANS, PrefsSchema, type Idea, type Look, type PlanId, type Recipe, type Shape, type Tweaks, type Prefs } from "@bloxreel/shared";
import type { createAdminSupabase } from "@/lib/supabase/admin";
import { putObject } from "./r2";
import { fetchGameInfo, rankLessons } from "./recipe";

// Everything the planner is told about a game and its owner, the same for a first video and a new version of one.

type Db = NonNullable<ReturnType<typeof createAdminSupabase>>;
export type Content = { music?: string; ownIdea?: string; ownIdeaPrefs?: unknown; [other: string]: unknown };

/** The stills the PC sent, kept so a new version can be planned without filming again. */
export const framesKey = (userId: string, videoId: string) => `u/${userId}/v/${videoId}/frames.json`;
export async function saveFrames(userId: string, videoId: string, data: object): Promise<void> {
  try {
    await putObject(framesKey(userId, videoId), Buffer.from(JSON.stringify(data)), "application/json");
  } catch (e) {
    Sentry.captureException(e); // the video itself is fine; only a later change of it would be planned without pictures
  }
}

/** This week's researched ideas; [] when the subscription does not have them. */
export async function freshIdeasFor(db: Db, plan: PlanId | null): Promise<Omit<Idea, "sourceUrl">[]> {
  if (!plan || !PLANS[plan].freshIdeas) return [];
  const { data } = await db.from("ideas").select("format, title, angle, skeleton").order("created_at", { ascending: false }).limit(5);
  return (data ?? []).flatMap((i: unknown) => IdeaSchema.omit({ sourceUrl: true }).safeParse(i).data ?? []);
}

/** `skipNote` = the video whose own note is passed separately as `wish`. */
export async function planContext(db: Db, userId: string, gameId: string, wish?: Prefs, skipNote?: string) {
  const [{ data: game }, { data: lessons }, { data: recent }, { data: sub }, { data: notes }] = await Promise.all([
    db.from("games").select("name, profile, universe_id").eq("id", gameId).maybeSingle(),
    db.from("lessons").select("text, evidence, confidence, weight").eq("game_id", gameId).is("retired_at", null).order("confidence", { ascending: false }).limit(50),
    db.from("videos").select("recipe").eq("game_id", gameId).not("recipe", "is", null).order("created_at", { ascending: false }).limit(20),
    db.from("subscriptions").select("plan").eq("user_id", userId).in("status", ["active", "past_due"]).limit(1).maybeSingle(),
    db.from("taste_notes").select("prefs, video_id").eq("user_id", userId).is("retired_at", null).order("created_at", { ascending: false }).limit(20),
  ]);
  const plan = isPlanId(sub?.plan) ? sub.plan : null;
  const gameName = game?.name ?? "Your game";
  let profile = (game?.profile ?? {}) as Record<string, unknown>;
  if (game?.universe_id && !profile.description && !profile.genre) {
    const info = await fetchGameInfo(game.universe_id);
    if (info) {
      profile = { ...profile, description: info.description, genre: info.genre, robloxName: info.name };
      await db.from("games").update({ profile }).eq("id", gameId);
    }
  }
  const text = (k: string) => (typeof profile[k] === "string" ? (profile[k] as string).slice(0, 1000) : "");
  const list = (k: string) => (Array.isArray(profile[k]) ? (profile[k] as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 20) : []);
  const content = (profile.contentSettings ?? {}) as Content;
  const own = plan && PLANS[plan].ownIdeas ? PrefsSchema.safeParse(content.ownIdeaPrefs).data : undefined;
  const past = ((notes ?? []) as { prefs: unknown; video_id: string | null }[]).filter((n) => !skipNote || n.video_id !== skipNote).map((n) => n.prefs);

  const freshIdeas = await freshIdeasFor(db, plan);

  const tweaks: Tweaks = mergePrefs([wish, own, ...past]).tweaks;
  const taste = mergePrefs(past).taste, ownerWishes = (wish ?? own)?.wishes ?? [];
  return {
    gameName,
    music: content.music,
    tweaks,
    input: {
      game: { name: gameName, genre: text("genre"), description: text("description"), mechanics: list("mechanics"), currencies: list("currencies"), rarityWords: list("rarityWords") },
      lessons: plan && PLANS[plan].learns ? rankLessons(lessons ?? []) : [],
      recentPremises: (recent ?? []).map((r) => (r.recipe as { hookText?: string } | null)?.hookText).filter((h): h is string => !!h),
      recentLooks: (recent ?? []).map((r) => (r.recipe as { look?: Look } | null)?.look).filter((l): l is Look => !!l).reverse(),
      recentShapes: (recent ?? []).map((r) => (r.recipe as { shape?: Shape } | null)?.shape).filter((s): s is Shape => !!s).reverse(),
      plan: plan ?? ("cheap" as const),
      ...(tweaks.look && { looks: [tweaks.look] }),
      ...(ownerWishes.length && { ownerWishes }),
      ...(taste.length && { taste }),
      ...(freshIdeas.length && { freshIdeas }),
    },
  };
}

/** The look and sound the owner asked for travel with the recipe to the editor. */
export const withTweaks = (recipe: Recipe, tweaks: Tweaks): Recipe => (Object.keys(tweaks).length ? Object.assign(recipe, { tweaks }) : recipe);
