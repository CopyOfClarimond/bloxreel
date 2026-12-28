"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { Clapperboard, CreditCard, Download, Link2, Lock, Menu as MenuIcon, Monitor, Plus, X } from "lucide-react";
import { toast, Toaster } from "sonner";
import { PLANS } from "@bloxreel/shared";
import { DOWNLOAD_URL } from "@/components/onboarding/mock";
import { isDemo } from "@/lib/env";
import { locked } from "@/lib/data/plan";
import { useDashboard } from "@/lib/data/store";
import { createBrowserSupabase } from "@/lib/supabase/client";
import AddGame from "./AddGame";
import { hasPlan } from "./freeVideo";
import Odometer from "./Odometer";
import Overlay from "./Overlay";
import VideoThumb from "./VideoThumb";
import { Skeleton } from "./ui";

export const GAME_TABS = [
  { slug: "approve", label: "To approve" },
  { slug: "scheduled", label: "Scheduled" },
  { slug: "posted", label: "Posted" },
  { slug: "working", label: "What's working" },
  { slug: "settings", label: "Settings" },
] as const;

const SECTIONS: Record<string, string> = { socials: "Socials", billing: "Billing", devices: "Devices", start: "Get started", upgrade: "Upgrade", account: "Account" };

function subscribeMobile(cb: () => void) {
  const m = window.matchMedia("(max-width: 767px)");
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}
const useIsMobile = () => useSyncExternalStore(subscribeMobile, () => window.matchMedia("(max-width: 767px)").matches, () => false);

function SidebarContent({ onNavigate, onAdd }: { onNavigate?: () => void; onAdd: () => void }) {
  const d = useDashboard();
  const path = usePathname();
  const link = (active: boolean) =>
    `flex items-center gap-3 rounded-[12px] px-3 py-2 text-sm font-semibold transition-colors duration-150 hover:bg-white/[0.06] ${active ? "bg-white/[0.08] text-text" : "text-muted"}`;
  return (
    <div className="flex min-h-full flex-col gap-4 p-4">
      <Link href="/app" replace={!!onNavigate} onClick={onNavigate} className="font-display text-xl font-black tracking-tight">
        BloxReel
      </Link>
      <nav aria-label="Games" className="flex flex-col gap-1">
        <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted">Games</p>
        {d.status === "loading" && [0, 1].map((i) => <Skeleton key={i} className="h-12" />)}
        {d.status !== "loading" &&
          d.games.map((g) => {
            const waiting = d.videos.filter((v) => v.gameId === g.id && v.status === "awaiting_approval").length;
            return (
              <Link key={g.id} href={`/app/games/${g.id}/approve`} replace={!!onNavigate} onClick={onNavigate} aria-current={path.startsWith(`/app/games/${g.id}/`) ? "true" : undefined} className={link(path.startsWith(`/app/games/${g.id}/`))}>
                <span className="w-6 shrink-0 overflow-hidden rounded-[5px] border border-white/15">
                  <VideoThumb id={g.id} hookText={g.name} />
                </span>
                <span className="min-w-0 flex-1 truncate">{g.name}</span>
                {locked(d, g.id) && <><Lock size={13} aria-hidden className="shrink-0" /><span className="sr-only">over your plan&apos;s limit, </span></>}
                <span className={`size-2 shrink-0 rounded-full ${waiting ? "bg-amber-400" : "bg-emerald-400"}`} />
                <span className="sr-only">{waiting ? `${waiting} to approve` : "all caught up"}</span>
              </Link>
            );
          })}
        <button type="button" onClick={() => (onAdd(), onNavigate?.())} className="btn btn-quiet mt-1 justify-start">
          <Plus size={16} aria-hidden /> Add game
        </button>
      </nav>
      <nav aria-label="Account" className="mt-auto flex flex-col gap-1">
        {[
          { slug: "socials", icon: Link2 },
          { slug: "billing", icon: CreditCard },
          { slug: "devices", icon: Monitor },
        ].map(({ slug, icon: Icon }) => (
          <Link key={slug} href={`/app/${slug}`} replace={!!onNavigate} onClick={onNavigate} aria-current={path === `/app/${slug}` ? "page" : undefined} className={link(path === `/app/${slug}`)}>
            <Icon size={16} aria-hidden /> {SECTIONS[slug]}
          </Link>
        ))}
        <a href={DOWNLOAD_URL} download className={link(false)}>
          <Download size={16} aria-hidden /> Download app
        </a>
        <Link href="/app/account" replace={!!onNavigate} onClick={onNavigate} aria-current={path === "/app/account" ? "page" : undefined} className="mt-2 flex items-center gap-3 rounded-[14px] border border-line p-2.5 transition-colors duration-150 hover:bg-white/[0.06]">
          <span aria-hidden className="grid size-9 place-items-center rounded-full bg-white/10 font-display text-sm font-black">{(d.account.email[0] ?? "").toUpperCase()}</span>
          <span className="min-w-0 text-xs">
            <span className="sr-only">Account and sign out. </span>
            <span className="block font-semibold">{d.status === "loading" ? "…" : d.account.plan ? `${PLANS[d.account.plan].label} plan` : "No plan yet"}</span>
            <span className="block truncate text-muted">{d.account.email}</span>
          </span>
        </Link>
      </nav>
    </div>
  );
}

function titleFor(path: string) {
  const [, , a, , tab] = path.split("/");
  if (a === "games") return GAME_TABS.find((t) => t.slug === tab)?.label ?? "Game";
  return SECTIONS[a] ?? "Dashboard";
}

export default function Shell({ children }: { children: ReactNode }) {
  const d = useDashboard();
  const path = usePathname();
  const mobile = useIsMobile();
  const [drawer, setDrawer] = useState(false);
  const [adding, setAdding] = useState(false);
  const low = d.account.runwayDays <= 3 && d.games.length > 0;
  const router = useRouter();
  const addNext = useRef(false);
  const { status } = d;
  const free = !hasPlan(d.account) && d.account.freeVideos > 0;

  // Retry can't fix an ended session, so check that first. Only a clear "not signed in" answer counts, not a lost connection.
  useEffect(() => {
    if (status !== "error") return;
    void createBrowserSupabase()?.auth.getUser().then(({ error }) => {
      if (error && error.name !== "AuthRetryableFetchError") location.assign(`/login?next=${encodeURIComponent(location.pathname)}`);
    });
  }, [status]);

  const left = d.account.videosLeft + d.account.packVideos; // pack videos count too (billing shows the same total)

  // If the desktop app takes focus (blur / tab hidden) within 1.5 s it opened; otherwise offer the download.
  const [opening, setOpening] = useState(false);
  const filmWeek = (e: MouseEvent<HTMLButtonElement>) => {
    if (opening) return;
    // A quick click ends :active before the CSS press shows; play it in full here.
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      e.currentTarget.animate([{ transform: "translate(0,0)" }, { transform: "translate(2px,2px) scale(0.95)" }, { transform: "translate(0,0)" }], { duration: 180, easing: "cubic-bezier(0.34, 1.56, 0.64, 1)" });
    }
    setOpening(true);
    let opened = false;
    const mark = () => { opened = true; };
    window.addEventListener("blur", mark);
    document.addEventListener("visibilitychange", mark);
    window.location.href = "bloxreel://film-week";
    setTimeout(() => {
      window.removeEventListener("blur", mark);
      document.removeEventListener("visibilitychange", mark);
      setOpening(false);
      if (!opened && document.hasFocus()) toast("Couldn't open the desktop app.", { action: { label: "Get it", onClick: () => router.push("/app/start") } });
    }, 1500);
  };

  return (
    <div className="min-h-dvh">
      <aside data-lenis-prevent className="fixed inset-y-0 left-0 hidden w-[264px] overflow-y-auto border-r border-line bg-surface md:block">
        <SidebarContent onAdd={() => setAdding(true)} />
      </aside>
      <div className="md:pl-[264px]">
        {isDemo && <div role="region" aria-label="Demo notice" className="bg-amber-400/15 px-4 py-2 text-center text-sm font-medium text-amber-800">Demo mode: sample data, nothing is saved.</div>}
        <header className="sticky top-0 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 max-sm:gap-x-3 border-b border-line bg-bg/85 px-4 py-3 backdrop-blur md:px-8">
          <button type="button" aria-label="Open menu" onClick={() => setDrawer(true)} className="btn btn-quiet size-10 !p-0 md:!hidden">
            <MenuIcon size={18} aria-hidden />
          </button>
          <h1 className="mr-auto font-display text-xl font-extrabold tracking-tight max-sm:min-w-0 max-sm:flex-1 max-sm:basis-32 max-sm:truncate max-sm:!text-nowrap max-sm:text-lg md:text-2xl">{titleFor(path)}</h1>
          {status === "loading" ? <Skeleton className="h-9 w-40" /> : status === "ready" && (<>
          {left === 0 ? (
            <Link href="/app/upgrade" className="btn btn-block btn-sm">
              <Clapperboard size={16} aria-hidden /> Get videos to film
            </Link>
          ) : (
            <button type="button" onClick={filmWeek} aria-busy={opening} title="Opens the desktop app" className="btn btn-block btn-sm">
              <Clapperboard size={16} aria-hidden />
              {opening ? <span aria-live="polite">Opening…</span> : (<>
                <span className="max-sm:hidden">Film next week</span>
                <span className="sm:hidden">Film week</span>
              </>)}
            </button>
          )}
          <span className="flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-semibold">
            <Odometer value={left} /> <span className="text-muted">{free && d.account.freeVideos === left ? "free " : ""}{left === 1 ? "video left" : "videos left"}</span>
          </span>
          {!free && <span className={`rounded-full border px-3 py-1.5 text-sm font-semibold tabular-nums ${low ? "border-amber-400/40 bg-amber-400/10 text-amber-800" : "border-line bg-surface text-muted"}`}>
            {d.account.runwayDays} {d.account.runwayDays === 1 ? "day" : "days"} of videos left
          </span>}
          </>)}
        </header>
        <main id="main" tabIndex={-1} className="p-4 md:p-8">{children}</main>
      </div>
      {drawer && (
        <Overlay side="left" label="Menu" onClose={() => {
            setDrawer(false);
            // Opened only after the menu is gone: two overlays at once leave the page scroll locked.
            if (addNext.current) setAdding(true);
            addNext.current = false;
          }} className="bg-surface">
          {(close) => (
            <>
              <button type="button" aria-label="Close menu" onClick={close} className="btn btn-quiet absolute right-3 top-3 z-10 size-9 !p-0">
                <X size={16} aria-hidden />
              </button>
              <SidebarContent onNavigate={close} onAdd={() => { addNext.current = true; }} />
            </>
          )}
        </Overlay>
      )}
      {adding && <AddGame onClose={() => setAdding(false)} />}
      <Toaster
        theme="light" position={mobile ? "top-center" : "bottom-right"} closeButton
        style={{ "--normal-bg": "var(--surface)", "--normal-text": "var(--text)", "--normal-border": "var(--line)" } as React.CSSProperties}
      />
    </div>
  );
}
