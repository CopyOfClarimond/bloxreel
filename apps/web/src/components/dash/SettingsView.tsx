"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { PLATFORM_RULES, type Platform } from "@bloxreel/shared";
import { useDashboard, useGameData } from "@/lib/data/store";
import type { ContentSettings, Game, TiktokOpts } from "@/lib/data/types";
import TikTokSection, { DEFAULT_TIKTOK, commercialInvalid } from "./TikTokSection";
import { Card, Chip, ErrorState, Skeleton, Toggle, useBusy } from "./ui";

const PLATFORMS = Object.keys(PLATFORM_RULES) as Platform[];
const DEFAULT_CONTENT: ContentSettings = { music: "hype", captionStyle: "bold", allowAi: false, avoid: "" };
const MUSIC: Record<ContentSettings["music"], string> = { hype: "Hype", chill: "Chill", funny: "Funny", epic: "Epic" };
const TIME_SUGGESTIONS = ["12:00", "18:00", "09:00", "15:00", "21:00"];

type Draft = { timezone: string; perDay: number; times: string[]; platforms: Platform[]; tiktok: TiktokOpts; autopilot: boolean; content: ContentSettings };

const ordered = (p: Platform[]) => PLATFORMS.filter((x) => p.includes(x));
const fromGame = (g: Game): Draft => ({
  timezone: g.settings.timezone, perDay: g.settings.perDay, times: [...g.settings.times].sort(),
  platforms: ordered(g.platforms), tiktok: g.settings.tiktok ?? DEFAULT_TIKTOK, autopilot: g.autopilot, content: g.settings.content ?? DEFAULT_CONTENT,
});

let zoneCache: string[] | null = null;
const NO_ZONES: string[] = [];
const useZones = () => useSyncExternalStore(() => () => {}, () => (zoneCache ??= Intl.supportedValuesOf("timeZone")), () => NO_ZONES);

/** shortcut: App Router has no route-change blocker, so this covers link clicks and tab close, not the browser Back button. */
function useUnsavedGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element).closest?.<HTMLAnchorElement>("a[href]");
      if (!a || a.target === "_blank" || e.metaKey || e.ctrlKey || e.shiftKey || a.origin !== location.origin || a.pathname === location.pathname) return;
      if (!window.confirm("You have unsaved changes. Leave without saving?")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    document.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [dirty]);
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = `s-${title.replace(/\W/g, "").toLowerCase()}`;
  return (
    <Card className="p-5">
      <section aria-labelledby={id} className="flex flex-col gap-3">
        <h2 id={id} className="font-display text-lg font-extrabold">{title}</h2>
        {children}
      </section>
    </Card>
  );
}

const Err = ({ id, text }: { id: string; text: string | null }) => (text ? <p id={id} role="alert" className="text-xs text-red-300">{text}</p> : null);

function SettingsForm({ game }: { game: Game }) {
  const d = useDashboard();
  const router = useRouter();
  const zones = useZones();
  const [busy, run] = useBusy();
  const base = fromGame(game);
  const [draft, setDraft] = useState<Draft>(base);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [apTried, setApTried] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const [leaving, setLeaving] = useState(false);

  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  useUnsavedGuard(dirty && !leaving);

  const set = (p: Partial<Draft>) => setDraft((x) => ({ ...x, ...p }));
  const touch = (k: string) => setTouched((t) => ({ ...t, [k]: true }));
  const show = (k: string) => submitted || touched[k];
  const socials = d.account.socials;
  const ttOn = draft.platforms.includes("tiktok");
  const needsPrivacy = ttOn && !draft.tiktok.privacy;
  const isPro = d.account.plan === "pro";

  const errors = {
    platforms: draft.platforms.length ? null : "Turn on at least one platform.",
    times: !draft.times.length ? "Add at least one time." : draft.times.some((t) => !t) || new Set(draft.times).size !== draft.times.length ? "Every time must be filled in and different." : null,
    tiktok: ttOn && commercialInvalid(draft.tiktok) ? "Pick at least one commercial content option." : null,
    autopilot: draft.autopilot && needsPrivacy ? "Choose who can see TikTok posts first." : null,
  };
  const invalid = Object.values(errors).some(Boolean);

  const toggleAutopilot = (v: boolean) => {
    if (v && needsPrivacy) return setApTried(true);
    set({ autopilot: v });
  };
  const togglePlatform = (p: Platform, on: boolean) => set({ platforms: ordered(on ? [...draft.platforms, p] : draft.platforms.filter((x) => x !== p)) });
  const setPerDay = (n: number) => set({ perDay: n, times: draft.times.slice(0, n) });
  const setTime = (i: number, v: string) => set({ times: draft.times.map((t, j) => (j === i ? v : t)) });
  const sortTimes = () => (touch("times"), set({ times: [...draft.times].sort() }));
  const addTime = () => set({ times: [...draft.times, TIME_SUGGESTIONS.find((t) => !draft.times.includes(t)) ?? "08:00"].sort() });
  const setContent = (p: Partial<ContentSettings>) => set({ content: { ...draft.content, ...p } });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (invalid) return void form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    const times = [...draft.times].sort();
    const next: Draft = { ...draft, times };
    void run(async () => {
      await d.saveSettings(
        game.id,
        {
          timezone: draft.timezone, perDay: draft.perDay, times, content: { ...draft.content, allowAi: isPro && draft.content.allowAi },
          tiktok: JSON.stringify(draft.tiktok) === JSON.stringify(DEFAULT_TIKTOK) ? null : draft.tiktok,
        },
        { platforms: draft.platforms, autopilot: draft.autopilot },
      );
      setDraft(next);
      setSubmitted(false);
    });
  };

  const remove = async () => {
    setLeaving(true);
    router.push("/app");
    await d.removeGame(game.id);
  };

  const zoneList = zones.includes(draft.timezone) ? zones : [draft.timezone, ...zones];
  const avoidLeft = 300 - draft.content.avoid.length;

  return (
    <form ref={form} onSubmit={submit} noValidate className="mx-auto flex max-w-2xl flex-col gap-4">
        <Section title="Posting">
          <label htmlFor="st-tz" className="text-sm font-semibold">Timezone</label>
          <select id="st-tz" className="field" value={draft.timezone} onChange={(e) => set({ timezone: e.target.value })}>
            {zoneList.map((z) => <option key={z} value={z}>{z}</option>)}
          </select>

          <p id="st-perday" className="mt-2 text-sm font-semibold">Posts per day</p>
          <div role="radiogroup" aria-labelledby="st-perday" className="inline-flex gap-1 self-start rounded-[12px] border border-line p-1">
            {[1, 2, 3].map((n) => (
              <button
                key={n} type="button" role="radio" aria-checked={draft.perDay === n} onClick={() => setPerDay(n)}
                className={`h-8 w-12 rounded-[8px] text-sm font-semibold tabular-nums transition-colors duration-150 ${draft.perDay === n ? "bg-white/15 text-text" : "text-muted"}`}
              >
                {n}
              </button>
            ))}
          </div>

          <p className="mt-2 text-sm font-semibold">Times</p>
          <ul className="flex flex-col gap-2">
            {draft.times.map((t, i) => (
              <li key={i} className="flex items-center gap-2">
                <input
                  type="time" aria-label={`Post time ${i + 1}`} className="field tabular-nums" value={t} required
                  onChange={(e) => setTime(i, e.target.value)} onBlur={sortTimes}
                  aria-invalid={show("times") && !!errors.times} aria-describedby="st-times-err"
                />
                <button type="button" aria-label={`Remove time ${i + 1}`} disabled={draft.times.length <= 1} onClick={() => set({ times: draft.times.filter((_, j) => j !== i) })} className="btn btn-quiet size-10 !p-0">
                  <X size={16} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <Err id="st-times-err" text={show("times") ? errors.times : null} />
          <button type="button" onClick={addTime} disabled={draft.times.length >= draft.perDay} className="btn btn-quiet self-start">
            <Plus size={16} aria-hidden /> Add time
          </button>

          <p className="mt-2 text-sm font-semibold">Platforms</p>
          <div className="divide-y divide-line">
            {PLATFORMS.map((p) => {
              const connected = !!socials.find((s) => s.platform === p)?.connected;
              return (
                <div key={p} className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <Toggle label={PLATFORM_RULES[p].label} checked={connected && draft.platforms.includes(p)} disabled={!connected} onChange={(on) => togglePlatform(p, on)} />
                  </div>
                  {!connected && <Link href="/app/socials" className="text-xs font-semibold underline underline-offset-2">Connect first</Link>}
                </div>
              );
            })}
          </div>
          <Err id="st-plat-err" text={show("platforms") ? errors.platforms : null} />
        </Section>

        {ttOn && (
          <Section title="TikTok defaults">
            <TikTokSection opts={draft.tiktok} onChange={(tiktok) => set({ tiktok })} handle={socials.find((s) => s.platform === "tiktok")?.handle ?? "@you"} />
            <Err id="st-tt-err" text={show("tiktok") ? errors.tiktok : null} />
          </Section>
        )}

        <Section title="Autopilot">
          <Toggle label="Autopilot" describedBy="st-ap-help" checked={draft.autopilot} onChange={toggleAutopilot} />
          <p id="st-ap-help" className="text-sm text-muted">On: every new video posts by itself at your posting times, no OK needed. Off: every video waits in To approve until you OK it. Either way you can edit or remove anything in Scheduled.</p>
          <Err id="st-ap-err" text={(apTried || submitted) && needsPrivacy ? "Choose who can see TikTok posts first, then turn autopilot on." : null} />
        </Section>

        <Section title="Content">
          <label htmlFor="st-music" className="text-sm font-semibold">Music vibe</label>
          <select id="st-music" className="field" value={draft.content.music} onChange={(e) => setContent({ music: e.target.value as ContentSettings["music"] })}>
            {Object.entries(MUSIC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <label htmlFor="st-cap" className="mt-2 text-sm font-semibold">Caption style</label>
          <select id="st-cap" className="field" value={draft.content.captionStyle} onChange={(e) => setContent({ captionStyle: e.target.value as ContentSettings["captionStyle"] })}>
            <option value="bold">Bold</option>
            <option value="clean">Clean</option>
          </select>
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <Toggle label="Allow AI clips" checked={isPro && draft.content.allowAi} disabled={!isPro} onChange={(allowAi) => setContent({ allowAi })} />
            </div>
            {!isPro && <Link href="/app/billing" aria-label="AI clips need Pro. See plans" className="rounded-full"><Chip tone="amber">Pro</Chip></Link>}
          </div>
          <label htmlFor="st-avoid" className="mt-2 text-sm font-semibold">Topics to avoid</label>
          <textarea
            id="st-avoid" className="field !h-24 resize-y !py-2" maxLength={300} value={draft.content.avoid} onChange={(e) => setContent({ avoid: e.target.value })}
            placeholder="For example: a rival game, politics" aria-describedby="st-avoid-n"
          />
          <p id="st-avoid-n" className="text-right text-xs tabular-nums text-muted">{avoidLeft} left</p>
        </Section>

        <Section title="Danger zone">
          {confirmRemove ? (
            <div role="alert" className="flex flex-col gap-3 rounded-[12px] border border-red-400/40 bg-red-400/10 p-4 text-sm">
              <p>Remove <strong>{game.name}</strong>? Its videos, schedule and lessons are deleted. This can&apos;t be undone.</p>
              <div className="flex gap-2">
                <button type="button" className="btn btn-danger" onClick={remove}>Yes, remove</button>
                <button type="button" className="btn btn-quiet" onClick={() => setConfirmRemove(false)}>Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" className="btn btn-danger self-start" onClick={() => setConfirmRemove(true)}>Remove game</button>
          )}
        </Section>

        <div className="sticky bottom-0 z-10 -mx-4 flex items-center justify-end gap-3 border-t border-line bg-bg/90 px-4 py-3 backdrop-blur md:static md:mx-0 md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none">
          {dirty && <span role="status" className="mr-auto text-sm text-muted">Unsaved changes</span>}
          <button type="submit" className="btn btn-block" disabled={!dirty || busy}>Save settings</button>
        </div>
    </form>
  );
}

export default function SettingsView() {
  const { gameId } = useParams<{ gameId: string }>();
  const d = useDashboard();
  const { game } = useGameData(gameId);
  if (d.status === "error") return <ErrorState onRetry={d.reload} what="settings" />;
  if (d.status === "loading" || !game) return <div className="mx-auto flex max-w-2xl flex-col gap-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40 rounded-[20px]" />)}</div>;
  return <SettingsForm game={game} />;
}
