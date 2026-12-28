// Questions asked inside the window: the webview's own confirm() does nothing on a Mac.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export function Ask({ text, yes, no, busy, onYes, onNo }: { text: string; yes: string; no: string; busy?: boolean; onYes: () => void; onNo: () => void }) {
  return (
    <section className="card" role="alertdialog" aria-label={text}>
      <h2>{text}</h2>
      <div className="pair">
        <button className="btn" autoFocus disabled={busy} onClick={onNo}>{no}</button>
        <button className="btn" disabled={busy} onClick={onYes}>{yes}</button>
      </div>
    </section>
  );
}

/** Tray Quit or the close button while a batch runs (lib.rs asks only then). */
export function QuitAsk({ stop }: { stop: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const un = listen("quit-asked", () => { void invoke("quit_ack"); setOpen(true); });
    return () => { void un.then((f) => f()); };
  }, []);
  if (!open) return null;
  return <Ask text="Stop filming and quit?" yes={busy ? "Stopping…" : "Stop and quit"} no="Keep filming" busy={busy} onNo={() => setOpen(false)}
    onYes={() => { setBusy(true); void stop().then(() => invoke("quit")); }} />;
}
