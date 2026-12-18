// The screen of the local test kit: one button, one video, then watch it. Nothing starts in Studio without a press.
import { useCallback, useEffect, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { call, errText, isSignedOut } from "./api";
import { scanAllowed, setScanAllowed } from "./highlights";
import { runBatch } from "./pipeline";
import { progress, stepOf, STEPS, track, type Tracked } from "./progress";
import { WrongPlaceError, type StudioInfo } from "./studio";

export type StudioStatus = { running: boolean; connected: boolean; mcpFound: boolean; directorOk: boolean };
type Ai = { mode: "claude" | "api" | "none"; note?: string };
type Result = { file: string; src: string; note?: string };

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
  const [video, setVideo] = useState<Tracked>();
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [result, setResult] = useState<Result>();
  const [watching, setWatching] = useState(false);
  const abort = useRef<AbortController | undefined>(undefined);
  const busy = useRef(false); // a double click must not film twice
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

  const film = async (pick?: StudioInfo) => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true); setStopping(false); setErr(undefined); setChoices(undefined); setVideo(undefined); setResult(undefined);
    abort.current = new AbortController();
    let last: Tracked | undefined;
    try {
      let s = pick;
      if (!s) {
        await invoke("mcp_connect");
        const r = await invoke<{ content?: { text?: string }[] }>("mcp_call", { tool: "list_roblox_studios", args: {} });
        const open = (JSON.parse(r.content?.[0]?.text ?? "{}") as { studios?: StudioInfo[] }).studios ?? [];
        if (open.length > 1) return setChoices(open);
        s = open[0];
      }
      if (!s) throw new Error("Open your game in Roblox Studio first.");
      const name = placeName(s);
      // The local server takes the place's name as the game id; studioId says exactly which Studio to film.
      const game = { id: name, name, placeId: s.placeId ?? null, universeId: s.universeId ?? 0, studioId: s.id };
      await runBatch(game, 1, abort.current.signal, (v) => { last = track(last, v, Date.now()); setVideo(last); }, undefined, true);
      if (last?.phase === "done") {
        const st = await call<{ file: string | null; note: string | null }>("/api/videos/status", { videoId: last.id });
        if (!st.file) throw new Error("The video was made but not saved. Try again.");
        setResult({ file: st.file, src: convertFileSrc(await invoke<string>("local_video", { file: st.file, action: "play" })), note: st.note ?? undefined });
      }
    } catch (e) {
      setErr(e instanceof WrongPlaceError ? "Several games are open in Studio. Close the ones you don't want to film, then try again." : errText(e));
    } finally {
      busy.current = false; setRunning(false);
    }
  };

  const file = (action: "open" | "reveal") => result && invoke("local_video", { file: result.file, action }).catch((e) => setErr(errText(e)));
  const watch = () => { setWatching(true); player.current?.showModal(); };
  const cancelled = stopping && !running;
  const problem = linked === false ? "The BloxReel helper is not running. Quit BloxReel and double-click Start BloxReel again." : err ?? (cancelled ? undefined : video?.error);
  const studioOk = !!studio?.running && studio.mcpFound && studio.directorOk;
  const ready = linked && studioOk;

  return (
    <main className="app test">
      <header className="row"><h1>BloxReel</h1><span className="pill">Test</span></header>

      {running ? (
        <section className="stage" key="run">
          <h2 className="big">{!video || stepOf(video.phase) < 0 ? "Getting ready" : STEPS[stepOf(video.phase)]!.label}</h2>
          {video && <Progress v={video} ai={ai?.mode !== "none"} />}
          <p className="muted">{video?.phase === "scan" ? "Claude is reading your game to find its craziest moments. Nothing in your game is changed." : !video || stepOf(video.phase) < 2 ? "Your character plays by itself. Keep Studio open and don't touch the game." : "Filming is done. You can use Studio again while we finish your video."}</p>
          <button className="btn" disabled={stopping} onClick={() => { setStopping(true); abort.current?.abort(); }}>{stopping ? "Stopping…" : "Stop"}</button>
        </section>
      ) : result ? (
        <section className="stage" key="done">
          <h2 className="big">Your video is ready</h2>
          <button className="poster" onClick={watch} aria-label="Watch your video">
            <video src={result.src} muted loop autoPlay playsInline onError={() => void invoke("log_error", { msg: "the app could not play the finished video" })} />
            <span className="play" aria-hidden="true" />
          </button>
          {result.note && <p className="muted">{result.note}</p>}
          <button className="btn btn-cta" onClick={watch}>Watch</button>
          <div className="pair"><button className="btn" onClick={() => void file("reveal")}>Show in folder</button><button className="btn" disabled={!ready} onClick={() => void film()}>Make another</button></div>
        </section>
      ) : choices ? (
        <section className="stage" key="pick">
          <h2 className="big">Which game?</h2>
          <p className="muted">You have {choices.length} games open in Studio.</p>
          <div className="list">{choices.map((s) => <button key={s.id} className="btn" onClick={() => void film(s)}>{placeName(s)}</button>)}</div>
          <button className="link" onClick={() => setChoices(undefined)}>Back</button>
        </section>
      ) : (
        <section className="stage" key="home">
          <h2 className="big">{problem ? "That didn't work" : "Turn your game into a short video"}</h2>
          {problem ? <p className="err" role="alert">{problem}</p> : <p className="muted">{cancelled ? "Stopped. Press the button to start again." : "BloxReel plays your game, films it and cuts the best moments. It takes about 6 minutes."}</p>}
          <ul className="checks">
            <Check ok={studio?.running}>{studio?.running ? "Roblox Studio is open" : "Open your game in Roblox Studio"}</Check>
            {studio && !studio.mcpFound && <Check ok={false}>Studio's MCP part was not found. Update Roblox Studio.</Check>}
            {studio && !studio.directorOk && <Check ok={false}>A BloxReel file is damaged. Unzip the test kit again.</Check>}
            <Check ok={ai && ai.mode !== "none"}>{!ai ? "Looking for Claude…" : ai.note ?? (ai.mode === "none" ? "No Claude: your videos get a simpler edit." : "Claude writes the story")}</Check>
          </ul>
          <button className="btn btn-cta btn-hero" disabled={!ready} onClick={() => void film()}><span className="hero-title">{problem && linked ? "Try again" : "Make a video"}</span></button>
          <ScanSwitch />
          {linked === false && <button className="btn" onClick={() => void connect()}>Check again</button>}
        </section>
      )}

      <footer><CopyReport /><span>{navigator.userAgent.includes("Mac") ? "The red button only hides this window. Cmd+Q quits." : "Closing this window only hides it. Quit from the tray icon."}</span></footer>

      <dialog ref={player} className="player" aria-label="Your video" onClose={() => setWatching(false)}>
        {watching && result && <video src={result.src} controls autoPlay loop playsInline onError={() => { player.current?.close(); void file("open"); }} />}
        <button className="btn close" onClick={() => player.current?.close()} aria-label="Close">✕</button>
      </dialog>
    </main>
  );
}
