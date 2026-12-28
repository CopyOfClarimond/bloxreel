"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { autopilotBlocked, gameLimitText, locked, upgradeHref } from "@/lib/data/plan";
import { useGameData, useDashboard } from "@/lib/data/store";
import { reducedMotion } from "@/lib/motion";
import Odometer from "./Odometer";
import { GAME_TABS } from "./Shell";
import { useSlide } from "./useSlide";
import { ErrorState, PlatformIcon, Skeleton, useBusy } from "./ui";

function usePop(value: number) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef(value);
  useEffect(() => {
    if (prev.current !== value && !reducedMotion())
      ref.current?.animate([{ transform: "scale(1)" }, { transform: "scale(1.3)", offset: 0.4 }, { transform: "scale(1)" }], { duration: 260, easing: "ease-out" });
    prev.current = value;
  }, [value]);
  return ref;
}

function Badge({ value }: { value: number }) {
  const ref = usePop(value);
  return (
    <span ref={ref} className="ml-2 inline-flex min-w-5 justify-center rounded-full bg-white/10 px-1.5 py-0.5 text-xs font-bold text-text">
      <Odometer value={value} />
    </span>
  );
}

export default function GameFrame({ children }: { children: ReactNode }) {
  const { gameId } = useParams<{ gameId: string }>();
  const path = usePathname();
  const router = useRouter();
  const d = useDashboard();
  const { game, awaiting, scheduled } = useGameData(gameId);
  const [busy, run] = useBusy();
  const nav = useRef<HTMLElement>(null);
  const ind = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  const idx = GAME_TABS.findIndex((t) => path.endsWith(`/${t.slug}`));
  const content = useSlide<HTMLDivElement>(idx);

  useLayoutEffect(() => {
    const place = () => {
      const a = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
      const i = ind.current;
      if (!a || !i) return;
      // show the active tab inside its own row; scrollIntoView would also move the page
      const n = nav.current!;
      n.scrollLeft = Math.min(a.offsetLeft, Math.max(n.scrollLeft, a.offsetLeft + a.offsetWidth - n.clientWidth));
      if (first.current) i.style.transition = "none";
      i.style.transform = `translateX(${a.offsetLeft}px) scaleX(${a.offsetWidth})`;
      i.style.opacity = "1";
      if (first.current) {
        void i.offsetWidth;
        i.style.transition = "";
        first.current = false;
      }
    };
    place();
    const ro = new ResizeObserver(place);
    if (nav.current) ro.observe(nav.current);
    return () => ro.disconnect();
  }, [path, game, awaiting.length, scheduled.length]);

  if (d.status === "loading") return <Skeleton className="h-24" />;
  if (!game && d.status === "error") return <ErrorState onRetry={d.reload} what="this game" />;
  if (!game)
    return (
      <div className="rounded-[20px] border border-line bg-surface p-10 text-center">
        <p className="font-display text-lg font-extrabold">Game not found</p>
        <Link href="/app" className="btn btn-quiet mt-4">Back to dashboard</Link>
      </div>
    );

  const toggleAutopilot = async () => {
    const on = !game.autopilot;
    // Without a saved privacy approve_videos refuses every video and autopilot never posts.
    if (on && autopilotBlocked(game, d.account.socials)) {
      toast.error("Choose who can see TikTok posts first.");
      return router.push(`/app/games/${game.id}/settings`);
    }
    if (!(await run(() => d.setAutopilot(game.id, on)))) return;
    toast.success(on
      ? `Autopilot on for ${game.name}. New videos post by themselves at ${game.settings.times.join(", ")}.`
      : `Autopilot off for ${game.name}. New videos wait for your OK in To approve.`);
  };
  const counts: Record<string, number | undefined> = { approve: awaiting.length, scheduled: scheduled.length };
  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="min-w-0 wrap-anywhere font-display text-2xl font-black tracking-tight">{game.name}</h2>
        <span className="flex items-center gap-2 text-muted">
          {game.platforms.map((p) => <PlatformIcon key={p} platform={p} size={16} />)}
        </span>
        <span id="autopilot-help" className="hidden min-w-[10rem] flex-1 text-right text-xs text-muted sm:block">
          {game.autopilot ? "Videos post by themselves at your times" : "Videos wait for your OK"}
        </span>
        <button
          type="button" role="switch" aria-checked={game.autopilot} aria-describedby="autopilot-help" disabled={busy}
          onClick={toggleAutopilot}
          className={`btn btn-quiet !h-8 gap-2 !px-3 text-xs max-sm:ml-auto ${game.autopilot ? "!border-emerald-400/40 !text-emerald-800" : "text-muted"}`}
        >
          <span className={`size-2 rounded-full ${game.autopilot ? "bg-emerald-400" : "bg-zinc-500"}`} />
          Autopilot {game.autopilot ? "on" : "off"}
        </button>
      </div>
      <nav ref={nav} aria-label="Game sections" className="relative mt-4 flex gap-1 overflow-x-auto border-b border-line">
        {GAME_TABS.map((t) => {
          const active = path.endsWith(`/${t.slug}`);
          const n = counts[t.slug];
          return (
            <Link
              key={t.slug} href={`/app/games/${game.id}/${t.slug}`} data-tab={t.slug} aria-current={active ? "page" : undefined}
              className={`flex shrink-0 items-center px-3 py-3 text-sm font-semibold transition-colors duration-150 hover:text-text ${active ? "text-text" : "text-muted"}`}
            >
              {t.label}
              {n !== undefined && <Badge value={n} />}
            </Link>
          );
        })}
        <span ref={ind} aria-hidden className="absolute bottom-0 left-0 h-0.5 w-px origin-left bg-white opacity-0 transition-transform duration-200 ease-out" />
      </nav>
      {locked(d, game.id) && (
        <div role="status" className="mt-6 flex flex-wrap items-center gap-3 rounded-[16px] border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-800">
          <span className="min-w-0 flex-1 basis-[260px]"><strong>This game can&apos;t film new videos.</strong> {gameLimitText(d.account.plan, d.games.length)} The games you added first keep filming. Everything here stays, and scheduled posts still go out.</span>
          <Link href={upgradeHref(d.account.plan)} className="btn btn-quiet">Upgrade</Link>
        </div>
      )}
      <div ref={content} className="pt-6">
        {children}
      </div>
    </div>
  );
}
