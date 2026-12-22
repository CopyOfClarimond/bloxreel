import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { call, errText, isSignedOut } from "./api";
import { runBatch } from "./pipeline";
import { track, type Tracked } from "./progress";
import { CopyReport, Progress, TestMode, type StudioStatus as Studio, ScanSwitch } from "./TestMode";
import { WrongPlaceError } from "./studio";

// Anything the page did not catch goes to the terminal and work/bloxreel.log too.
const report = (kind: string, e: unknown) => void invoke("log_error", { msg: `${kind}: ${e instanceof Error ? e.stack ?? e.message : String(e)}` }).catch(() => {});
window.addEventListener("error", (e) => report("page error", e.error ?? e.message));
window.addEventListener("unhandledrejection", (e) => report("page promise", e.reason));

type Session = "loading" | "out" | "in" | "test";
type Game = { id: string; name: string; placeId: number | null; universeId: number; perDay: number; times: string[] };
type Me = { email: string; plan: "cheap" | "pro" | "studio" | null; credits: number; /** of the credits: free ones */ freeVideos?: number; games: Game[] };

export function App() {
  const [session, setSession] = useState<Session>("loading");
  useEffect(() => {
    // Optimistic: show the signed-in screen at once if a token exists, verify in the background.
    invoke<{ hasToken: boolean; testMode: boolean }>("config").then(async (c) => {
      if (c.testMode) return setSession("test");
      setSession(c.hasToken ? "in" : "out");
      if (c.hasToken) await call("/api/me").catch((e) => isSignedOut(e) && setSession("out"));
    });
  }, []);
  if (session === "loading") return null;
  if (session === "test") return <TestMode />;
  return session === "out" ? <SignIn onDone={() => setSession("in")} /> : <Home onSignedOut={() => setSession("out")} />;
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState<string>();
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);
  // Reset on mount: React dev mounts twice, and a leftover `true` made the poll loop quit before the first poll.
  useEffect(() => { stop.current = false; return () => { stop.current = true; }; }, []);

  const start = async () => {
    setBusy(true); setErr(undefined);
    try {
      const r = await invoke<{ deviceCode: string; userCode: string; intervalS?: number }>("device_start");
      setCode(r.userCode);
      let wait = Math.max(3, r.intervalS ?? 5) * 1000;
      while (!stop.current) {
        await new Promise((res) => setTimeout(res, wait));
        const s = await invoke<string>("device_poll", { deviceCode: r.deviceCode });
        if (s === "slow_down") wait += 5000;
        if (s === "approved") return onDone();
        if (s === "denied" || s === "expired") throw new Error(s === "denied" ? "Link was denied." : "Code expired. Try again.");
      }
    } catch (e) {
      setErr(errText(e)); setCode(undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="app">
      <h1>Link this PC to BloxReel</h1>
      <p className="muted">We open your browser. Check the code matches, then press Approve.</p>
      {code && <div className="code" aria-live="polite">{code}</div>}
      {err && <p className="err" role="alert">{err}</p>}
      <button className="btn btn-cta" disabled={busy} onClick={start}>{busy ? "Waiting for approval…" : err ? "Retry" : "Sign in with browser"}</button>
    </main>
  );
}

function Home({ onSignedOut }: { onSignedOut: () => void }) {
  const [studio, setStudio] = useState<Studio>();
  const [games, setGames] = useState<Game[]>(() => JSON.parse(localStorage.getItem("games") ?? "[]"));
  const [gameId, setGameId] = useState("");
  const [count, setCount] = useState(7);
  const [me, setMe] = useState<Me>();
  const [videos, setVideos] = useState<Record<string, Tracked>>({});
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [err, setErr] = useState<string>();
  const abort = useRef<AbortController | undefined>(undefined);
  const stopRef = useRef(false);
  const [week, setWeek] = useState(0);
  const [weekDone, setWeekDone] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [wrong, setWrong] = useState<{ msg: string; canForce: boolean }>();
  const last = useRef<{ n: number; soft?: () => boolean }>({ n: 0 });
  const [hideNote] = useState(() => !localStorage.getItem("hideNote"));

  const guard = useCallback((e: unknown) => (isSignedOut(e) ? onSignedOut() : setErr(errText(e))), [onSignedOut]);

  useEffect(() => {
    const tick = () => invoke<Studio>("studio_status").then(setStudio).catch(() => {});
    tick();
    const t = setInterval(tick, 3000);
    return () => clearInterval(t);
  }, []);

  // quiet: a failed refresh must not put an error over a working screen. Signed out still signs out.
  const loadGames = useCallback((quiet = false) => {
    call<Me>("/api/me").then((r) => {
      setMe(r); setGames(r.games); localStorage.setItem("games", JSON.stringify(r.games));
    }).catch((e) => { if (!quiet || isSignedOut(e)) guard(e); });
  }, [guard]);
  useEffect(() => loadGames(), [loadGames]);
  // Credits bought or games added on the website show up without a restart.
  useEffect(() => {
    if (running) return;
    const onFocus = () => loadGames(true);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [running, loadGames]);
  useEffect(() => { if (!gameId && games[0]) setGameId(games[0].id); }, [games, gameId]);

  const run = async (n: number, soft?: () => boolean, force = false) => {
    const g = games.find((x) => x.id === gameId);
    if (!g) return;
    last.current = { n, soft };
    setErr(undefined); setNotice(undefined); setWrong(undefined); setRunning(true); setVideos({}); setWeekDone(false);
    localStorage.setItem("hideNote", "1");
    abort.current = new AbortController();
    try {
      setNotice(await runBatch(g, n, abort.current.signal, (v) => setVideos((m) => ({ ...m, [v.id]: track(m[v.id], v, Date.now()) })), soft, force));
    } catch (e) {
      if (e instanceof WrongPlaceError) setWrong({ msg: e.message, canForce: e.canForce }); else guard(e);
    } finally {
      setRunning(false);
      loadGames();
    }
  };
  const make = () => { setWeek(0); return run(count); };

  const left = me && (me.freeVideos && me.freeVideos === me.credits ? `${me.credits} free ${me.credits === 1 ? "video" : "videos"} left` : `${me.credits} left`); // display only; the real flag is isTrial from reserve
  const ready = !!me && !!studio?.running && studio.mcpFound && studio.directorOk && !!gameId;
  const game = games.find((g) => g.id === gameId);
  const weekTotal = me && game ? Math.min((game.perDay ?? 0) * 7, me.credits) : 0;
  const weekBlock = !me || !studio ? "Loading…"
    : !studio.running ? "Open Roblox Studio with your game first."
    : !studio.mcpFound || !studio.directorOk ? "Studio is not ready. See the status above."
    : me.credits <= 0 ? "No videos left — get more on the website"
    : !game ? "Pick a game first."
    : weekTotal < 1 ? "This game has no posting plan yet. Set it on the website."
    : undefined;

  const filmWeek = () => {
    if (weekBlock || running) return;
    setWeek(weekTotal); stopRef.current = false; setStopping(false);
    void run(weekTotal, () => stopRef.current).then(() => setWeekDone(true));
  };
  // Tray / deep link ask for a start; wait until me + studio are loaded so the same guards apply.
  const [wantFilm, setWantFilm] = useState(false);
  useEffect(() => {
    const take = () => invoke<boolean>("take_film_week").then((b) => b && setWantFilm(true)).catch(() => {});
    take();
    const un = listen("film-week", take);
    return () => { void un.then((f) => f()); };
  }, []);
  useEffect(() => {
    if (!wantFilm || !me || !studio || (games.length > 0 && !gameId)) return;
    setWantFilm(false);
    filmWeek();
  });

  const list = Object.values(videos);
  const weekLive = running && week > 0;
  const otherGames = games.filter((g) => g.id !== gameId);
  const status = weekLive ? `Filming video ${Math.min(list.length, week)} of ${week}` : weekDone ? "Week finished." : "";
  return (
    <main className="app">
      <section className="card hero" aria-label="Film next week">
        <button className="btn btn-cta btn-hero" disabled={!!weekBlock || running} onClick={filmWeek} aria-describedby="week-sub">
          <span className="hero-title">Film next week</span>
          <span id="week-sub" className="hero-sub">
            {weekBlock ?? `${weekTotal} videos for ${game?.name} · Studio must be open`}
          </span>
        </button>
        {weekLive && <>
          <p className="num">{status}</p>
          <button className="btn" onClick={() => { stopRef.current = true; setStopping(true); }} disabled={stopping}>
            {stopping ? "Stopping after this video…" : "Cancel after this video"}
          </button>
        </>}
        {weekDone && !running && otherGames.length > 0 && (
          <p>Next: open {otherGames[0]!.name} in Studio to film its week.</p>
        )}
        <div className="sr" aria-live="polite" role="status">{status}</div>
      </section>
      <div className="row"><h1>BloxReel</h1></div>
      <section className="card" aria-label="Studio status">
        <div className="row"><span><span className={`dot ${studio?.running ? "on" : ""}`} />Roblox Studio {studio?.running ? "is open" : "is closed"}</span></div>
        {studio && !studio.mcpFound && <span className="err">Studio MCP not found. Update Roblox Studio.</span>}
        {studio && !studio.directorOk && <span className="err">Director files failed their hash check. Reinstall the app.</span>}
      </section>
      <section className="card">
        <div className="row"><h2>Make videos</h2>{me && <span className="muted num">{left}</span>}</div>
        <label className="muted">Game
          <select className="field" value={gameId} onChange={(e) => setGameId(e.target.value)} disabled={running}>
            {games.length === 0 && <option value="">No games yet</option>}
            {games.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>
        <label className="muted">Videos in this batch
          <input className="field num" type="number" min={1} max={14} value={count} disabled={running}
            onChange={(e) => setCount(Math.min(14, Math.max(1, Number(e.target.value) || 1)))} />
        </label>
        <ScanSwitch disabled={running} />
        {notice && <p className="muted" role="status">{notice}</p>}
        {err && <p className="err" role="alert">{err} <button className="btn" onClick={() => loadGames()}>Retry</button></p>}
        {wrong && <p className="err" role="alert">{wrong.msg} {wrong.canForce && !running && (
          <button className="btn" onClick={() => void run(last.current.n, last.current.soft, true)}>Film it anyway</button>)}</p>}
        {Object.values(videos).some((v) => v.stage === "scanning") && <p className="muted">Claude is reading your game to find its craziest moments. This happens once per game and changes nothing in it.</p>}
        {Object.values(videos).some((v) => v.stage === "recording") && <p className="muted">Studio is playing by itself. Your mouse is free, just keep Studio open.</p>}
        {running && hideNote && <p className="muted">Closing this window only hides it. BloxReel keeps working from the tray.</p>}
        {running
          ? <button className="btn" onClick={() => abort.current?.abort()}>Cancel batch</button>
          : <button className="btn" disabled={!ready} onClick={make}>Make videos</button>}
        {!studio?.running && <span className="muted">Open Roblox Studio with your game first.</span>}
      </section>
      {list.length > 0 && (
        <section className="card" aria-live="polite">
          {list.map((v, i) => (
            <div key={v.id} style={{ display: "grid", gap: 6 }}>
              <div className="row"><span>Video {i + 1}</span>
                {v.stage === "failed" ? <span className="err">Failed</span> : v.stage === "done" && <span className="ok">Ready</span>}</div>
              {v.stage !== "failed" && v.stage !== "done" && <Progress v={v} />}
              {v.error && <span className="err">{v.error}</span>}
              {v.note && <span className="muted">{v.note}</span>}
              {v.previewUrl && <button className="btn" onClick={() => void invoke("open_preview", { query: encodeURIComponent(v.previewUrl!).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()) })}>Watch your video</button>}
            </div>
          ))}
        </section>
      )}
      <button className="btn" onClick={() => invoke("sign_out").then(onSignedOut)}>Sign out</button>
      <footer><CopyReport /></footer>
    </main>
  );
}
