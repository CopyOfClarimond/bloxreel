// The screen of the local test kit: one button, one video, then watch it. Nothing starts in Studio without a press.
import { useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { FREE, KIT_CHIPS, WISH_MAX } from "@bloxreel/shared";
import { call, errText, isSignedOut } from "./api";
import { scanAllowed, setScanAllowed } from "./highlights";
import { QuitAsk } from "./Ask";
import { runBatch, stopBatch } from "./pipeline";
import { progress, stepOf, STEPS, track, type Tracked } from "./progress";
import { NO_STUDIO, WrongPlaceError, type StudioInfo } from "./studio";

export type StudioStatus = { running: boolean; connected: boolean; mcpFound: boolean; directorOk: boolean };
type Ai = { mode: "claude" | "api" | "none"; note?: string };
type Result = { id: string; version: number; file: string; src: string; note?: string };
type Status = { status: string; file: string | null; note: string | null; error: string | null; step: string | null };

const videoTitle = (file: string) => file.split(/[\\/]/).pop()!.replace(/\.mp4$/i, "");
const playable = async (file: string) => convertFileSrc(await invoke<string>("local_video", { file, action: "play" }));

/** "Mini Golf (placeId: 123)" / "Mini Golf.rbxl" -> "Mini Golf": this name ends up on the video. */
export const placeName = (s: StudioInfo) => (s.name ?? s.file ?? "").replace(/\s*\(placeId: \d+\)\s*$/, "").replace(/\.rbxlx?$/i, "").split(/[\\/]/).pop()!.trim().slice(0, 60) || "My game";

async function link() {
  const r = await invoke<{ deviceCode: string }>("device_start");
  if ((await invoke<string>("device_poll", { deviceCode: r.deviceCode })) !== "approved") throw new Error("The helper did not answer. Close BloxReel and start it again.");
}

export function CopyReport() {
  const [state, setState] = useState<"" | "ok" | "bad">("");
  const copy = async () => {
    setState(await invoke("copy_problem_report").then(() => "ok" as const, (e) => (errText(e), "bad" as const)));
    setTimeout(() => setState(""), 2500);
  };
  return <button className="link" onClick={copy} aria-live="polite">{state === "ok" ? "Copied. Paste it in a message." : state === "bad" ? "Could not copy. Try again." : "Copy problem report"}</button>;
}

/** "Make it again, but...": asks the helper for a new version and waits for it. */
function Revise({ result, onDone, onBusy }: { result: Result; onDone: (r: Result) => void; onBusy: (working: boolean) => void }) {
  const [wish, setWish] = useState("");
  const [step, setStep] = useState<string>(); // set while working
  const [err, setErr] = useState<string>();
  const busy = useRef(false); // a double click must not ask twice
  if (result.version >= FREE.videos) return <p className="muted">That was the last free change.</p>;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy.current) return;
    busy.current = true;
    onBusy(true);
    setErr(undefined); setStep("Reading what you asked");
    try {
      const { videoId } = await call<{ videoId: string }>("/api/videos/revise", { videoId: result.id, wish });
      for (;;) {
        const s = await call<Status>("/api/videos/status", { videoId });
        if (s.status === "ready" && s.file) {
          onDone({ id: videoId, version: result.version + 1, file: s.file, src: await playable(s.file), note: s.note ?? undefined });
          setWish("");
          return;
        }
        if (s.status === "failed") throw new Error(s.error ?? "");
        setStep(s.step ?? "Working");
        await new Promise((r) => setTimeout(r, 1500));
      }
    } catch (e) {
      setErr(errText(e));
    } finally {
      busy.current = false; setStep(undefined); onBusy(false);
    }
  };

  return (
    <form className="card" onSubmit={(e) => void send(e)}>
      <label htmlFor={`wish-${result.id}`}><h2>What should we change?</h2></label>
      <textarea id={`wish-${result.id}`} className="field" rows={3} maxLength={WISH_MAX} value={wish} disabled={!!step} onChange={(e) => setWish(e.target.value)} />
      <span className="muted num">{wish.length}/{WISH_MAX}</span>
      <div className="chips">{KIT_CHIPS.map((x) => <button key={x} type="button" className="btn" disabled={!!step} onClick={() => setWish((w) => (w ? `${w}, ${x}` : x).slice(0, WISH_MAX))}>{x}</button>)}</div>
      {err && <p className="err" role="alert">{err}</p>}
      <button className="btn btn-cta" disabled={!!step}>{err ? "Try again" : `Make version ${result.version + 1}`}</button>
      <p className="muted" aria-live="polite">{step && `${step}…`}</p>
    </form>
  );
}

/** Title, bar, time left and the four steps. */
export function Progress({ v, ai = true }: { v: Tracked; ai?: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const { done, left } = progress(v, Math.max(now, v.since), ai);
  const at = stepOf(v.phase);
  return (
    <div className="steps">
      <div className="bar" role="progressbar" aria-label="Video progress" aria-valuenow={Math.round(done * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{ transform: `scaleX(${done})` }} /></div>
      <p className="muted num">{left}</p>
      <ol>
        {STEPS.map((s, i) => (
          <li key={s.label} className={i < at ? "past" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
            <span className="tick" aria-hidden="true">{i < at ? "✓" : ""}</span>{s.label}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** On by default; the scripts are only read, and only to find moments. */
export function ScanSwitch({ disabled }: { disabled?: boolean }) {
  const [on, setOn] = useState(scanAllowed);
  return (
    <label className="switch">
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => { setScanAllowed(e.target.checked); setOn(e.target.checked); }} />
      <span>Let Claude read my game's scripts to find rare moments. It only reads them and changes nothing.</span>
    </label>
  );
}

function Check({ ok, children }: { ok: boolean | undefined; children: React.ReactNode }) {
  return <li className={ok ? "past" : ""}><span className="tick" aria-hidden="true">{ok ? "✓" : ""}</span><span>{children}</span></li>;
}

export function TestMode() {
  const [linked, setLinked] = useState<boolean>(); // undefined = still connecting
  const [ai, setAi] = useState<Ai>();
  const [studio, setStudio] = useState<StudioStatus>();
  const [err, setErr] = useState<string>();
  const [choices, setChoices] = useState<StudioInfo[]>();
  const [videos, setVideos] = useState<Record<string, Tracked>>({});
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [results, setResults] = useState<Result[]>([]);
  const [shown, setShown] = useState(0); // which finished video is on screen
  const wanted = useRef(1); // videos asked for: "Which game?", "Try again" and "Make another" keep it
  const [watching, setWatching] = useState(false);
  const [revising, setRevising] = useState(0); // versions being made right now
  const abort = useRef<AbortController | undefined>(undefined);
  const busy = useRef(false); // a double click must not film twice
  const batch = useRef<Promise<unknown>>(undefined);
  const player = useRef<HTMLDialogElement>(null);

  const connect = useCallback(async () => {
    try {
      const me = () => call<{ ai: Ai }>("/api/me");
      const r = await me().catch(async (e) => { if (!isSignedOut(e)) throw e; await link(); return me(); });
      setAi(r.ai); setLinked(true);
    } catch (e) {
      errText(e); setLinked(false);
    }
  }, []);
  useEffect(() => {
    void connect();
    const onFocus = () => { if (!busy.current) void connect(); }; // logged in to Claude meanwhile? Notice it.
    window.addEventListener("focus", onFocus);
    const tick = () => void invoke<StudioStatus>("studio_status").then(setStudio).catch(() => {});
    tick();
    const t = setInterval(tick, 3000);
    return () => { window.removeEventListener("focus", onFocus); clearInterval(t); };
  }, [connect]);

  const film = async (pick?: StudioInfo, n = 1) => {
    if (busy.current) return;
    busy.current = true;
    wanted.current = n;
    setRunning(true); setStopping(false); setErr(undefined); setChoices(undefined); setVideos({}); setResults([]); setShown(0);
    abort.current = new AbortController();
    const seen: Record<string, Tracked> = {};
    try {
      try {
        let s = pick;
        if (!s) {
          await invoke("mcp_connect");
          const r = await invoke<{ content?: { text?: string }[] }>("mcp_call", { tool: "list_roblox_studios", args: {} });
          const open = (JSON.parse(r.content?.[0]?.text ?? "{}") as { studios?: StudioInfo[] }).studios ?? [];
          if (open.length > 1) return setChoices(open);
          s = open[0];
        }
        if (!s) throw new Error(NO_STUDIO);
        const name = placeName(s);
        // The local server takes the place's name as the game id; studioId says exactly which Studio to film.
        const game = { id: name, name, placeId: s.placeId ?? null, universeId: s.universeId ?? 0, studioId: s.id };
        batch.current = runBatch(game, n, abort.current.signal, (v) => { seen[v.id] = track(seen[v.id], v, Date.now()); setVideos({ ...seen }); }, undefined, true);
        await batch.current;
      } catch (e) {
        setErr(e instanceof WrongPlaceError ? "Several games are open in Studio. Close the ones you don't want to film, then try again." : errText(e));
      }
      // Finished videos are shown, also after Stop or a late error.
      const made: Result[] = [];
      for (const v of Object.values(seen).filter((v) => v.phase === "done")) {
        try {
          const st = await call<Status>("/api/videos/status", { videoId: v.id });
          if (!st.file) throw new Error("The video was made but not saved. Try again.");
          made.push({ id: v.id, version: 1, file: st.file, src: await playable(st.file), note: st.note ?? undefined });
        } catch (e) {
          setErr(errText(e));
        }
      }
      setResults(made);
    } finally {
      busy.current = false; setRunning(false);
    }
  };

  const list = Object.values(videos);
  const finished = list.filter((v) => v.phase === "done" || v.phase === "failed").length;
  const video = list.find((v) => v.phase !== "done" && v.phase !== "failed") ?? list.at(-1); // the one being worked on
  const result = results[shown];
  const file = (action: "open" | "reveal") => result && invoke("local_video", { file: result.file, action }).catch((e) => setErr(errText(e)));
  const watch = () => { setWatching(true); player.current?.showModal(); };
  const cancelled = stopping && !running;
  const problem = linked === false ? "The BloxReel helper is not running. Quit BloxReel and double-click Start BloxReel again." : err ?? (cancelled ? undefined : list.find((v) => v.error)?.error);
  const studioOk = !!studio?.running && studio.mcpFound && studio.directorOk;
  const ready = linked && studioOk;

  return (
    <main className="app test">
      <QuitAsk stop={() => stopBatch(abort.current, batch.current)} />
      <header className="row"><h1>BloxReel</h1><span className="pill">Test</span></header>

      {running ? (
        <section className="stage" key="run">
          <h2 className="big">{!video || stepOf(video.phase) < 0 ? "Getting ready" : STEPS[stepOf(video.phase)]!.label}</h2>
          {wanted.current > 1 && <p className="num">Video {Math.min(finished + 1, wanted.current)} of {wanted.current}</p>}
          {video && <Progress v={video} ai={ai?.mode !== "none"} />}
          <p className="muted">{video?.phase === "scan" ? "Claude is reading your game to find its craziest moments. Nothing in your game is changed." : !video || stepOf(video.phase) < 2 ? "Your character plays by itself. Keep Studio open and don't touch the game." : "Filming is done. You can use Studio again while we finish your video."}</p>
          <button className="btn" disabled={stopping} onClick={() => { setStopping(true); abort.current?.abort(); }}>{stopping ? "Stopping…" : "Stop"}</button>
        </section>
      ) : result ? (
        <section className="stage" key="done">
          <h2 className="big">{wanted.current === 1 ? "Your video is ready" : `${results.length} of ${wanted.current} videos are ready`}</h2>
          <button className="poster" onClick={watch} aria-label="Watch your video">
            <video src={result.src} muted loop autoPlay playsInline onError={() => void invoke("log_error", { msg: "the app could not play the finished video" })} />
            <span className="play" aria-hidden="true" />
          </button>
          {results.length > 1 && <div className="pair">{results.map((r, i) => <button key={r.file} className="btn" aria-pressed={i === shown} onClick={() => setShown(i)}>Video {i + 1}</button>)}</div>}
          <p className="name">{videoTitle(result.file)}</p>
          {result.note && <p className="muted">{result.note}</p>}
          <button className="btn btn-cta" onClick={watch}>Watch</button>
          <div className="pair"><button className="btn" onClick={() => void file("reveal")}>Show in folder</button><button className="btn" disabled={!ready || revising > 0} onClick={() => void film(undefined, wanted.current)}>Make another</button></div>
          {/* All stay mounted, so switching videos keeps a running change and typed text. */}
          {results.map((r, i) => <div key={i} hidden={i !== shown}><Revise result={r} onDone={(n) => setResults((all) => all.map((x) => (x.id === r.id ? n : x)))} onBusy={(on) => setRevising((c) => c + (on ? 1 : -1))} /></div>)}
        </section>
      ) : choices ? (
        <section className="stage" key="pick">
          <h2 className="big">Which game?</h2>
          <p className="muted">You have {choices.length} games open in Studio.</p>
          <div className="list">{choices.map((s) => <button key={s.id} className="btn" onClick={() => void film(s, wanted.current)}>{placeName(s)}</button>)}</div>
          <button className="link" onClick={() => setChoices(undefined)}>Back</button>
        </section>
      ) : (
        <section className="stage" key="home">
          <h2 className="big">{problem ? "That didn't work" : "Turn your game into a short video"}</h2>
          {problem ? <p className="err" role="alert">{problem}</p> : <p className="muted">{cancelled ? "Stopped. Press the button to start again." : "BloxReel plays your game, films it and cuts the best moments. It takes about 6 minutes, a week about 25."}</p>}
          <ul className="checks">
            <Check ok={studio?.running}>{studio?.running ? "Roblox Studio is open" : "Open your game in Roblox Studio"}</Check>
            {studio && !studio.mcpFound && <Check ok={false}>Studio's MCP part was not found. Update Roblox Studio.</Check>}
            {studio && !studio.directorOk && <Check ok={false}>A BloxReel file is damaged. Unzip the test kit again.</Check>}
            <Check ok={ai && ai.mode !== "none"}>{!ai ? "Looking for Claude…" : ai.note ?? (ai.mode === "none" ? "No Claude: your videos get a simpler edit." : "Claude writes the story")}</Check>
          </ul>
          <button className="btn btn-cta btn-hero" disabled={!ready} onClick={() => void film(undefined, problem ? wanted.current : 1)}><span className="hero-title">{problem && linked ? "Try again" : "Make a video"}</span></button>
          <button className="btn" disabled={!ready} onClick={() => void film(undefined, 7)}>Make a week (7 videos)</button>
          <ScanSwitch />
          {linked === false && <button className="btn" onClick={() => void connect()}>Check again</button>}
        </section>
      )}

      <footer><CopyReport /><span>{running ? "You can minimize this window, but keep the Studio window open (other windows on top are fine)." : navigator.userAgent.includes("Mac") ? "The red button only hides this window. Cmd+Q quits." : "Closing this window only hides it. Quit from the tray icon."}</span></footer>

      <dialog ref={player} className="player" aria-label="Your video" onClose={() => setWatching(false)}>
        {watching && result && <video src={result.src} controls autoPlay loop playsInline onError={() => { player.current?.close(); void file("open"); }} />}
        <button className="btn close" onClick={() => player.current?.close()} aria-label="Close">✕</button>
      </dialog>
    </main>
  );
}
