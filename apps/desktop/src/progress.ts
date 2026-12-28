// Turns the pipeline's technical stages into the steps a person sees, with a rough time left. Pure, so vitest can run it.
import type { VideoState } from "./pipeline";

export type Phase = "start" | "scan" | "play" | "moments" | "clips" | "story" | "cut" | "save" | "done" | "failed";
export type Tracked = VideoState & { phase: Phase; since: number };

/** The pipeline says "editing" and "uploading" twice each; what came before tells which one it is. */
export function nextPhase(prev: Phase, v: Pick<VideoState, "stage" | "p">): Phase {
  switch (v.stage) {
    case "waiting": return "start";
    case "scanning": return "scan";
    case "recording": return "play";
    case "editing":
      if (prev === "start" || prev === "scan" || prev === "play" || prev === "moments") return "moments";
      return prev === "cut" || (prev === "story" && v.p > 0) ? "cut" : "story";
    case "uploading": return prev === "story" || prev === "cut" || prev === "save" ? "save" : "clips";
    default: return v.stage;
  }
}

export function track(prev: Tracked | undefined, v: VideoState, now: number): Tracked {
  const phase = nextPhase(prev?.phase ?? "start", v);
  return { ...v, phase, since: prev?.phase === phase ? prev.since : now };
}

// Rough seconds per step, measured on 1080p runs; the story depends on the AI.
const SECS: [Phase, number][] = [["start", 10], ["play", 130], ["moments", 35], ["clips", 10], ["story", 110], ["cut", 45], ["save", 5]];

/** Rows of the progress list. Both "clips" and "save" belong to the row before them. */
export const STEPS: { label: string; phases: Phase[] }[] = [
  { label: "Finding the best video ideas in your game", phases: ["start", "scan"] },
  { label: "Playing your game", phases: ["play"] },
  { label: "Picking the best moments", phases: ["moments", "clips"] },
  { label: "Writing the story", phases: ["story"] },
  { label: "Cutting the video", phases: ["cut", "save"] },
];
export const stepOf = (p: Phase) => STEPS.findIndex((s) => s.phases.includes(p));

export function progress(v: Tracked, now: number, ai = true): { done: number; left: string } {
  if (v.phase === "done") return { done: 1, left: "" };
  if (v.phase === "scan") return { done: 0.02, left: "A few minutes, once per game" };
  const i = SECS.findIndex(([p]) => p === v.phase);
  if (i < 0) return { done: 0, left: "" };
  const secs = SECS.map(([p, s]) => (p === "story" && !ai ? 3 : s));
  // A step without its own progress fills with time and slows down near its end instead of standing still.
  const part = v.phase === "play" || v.phase === "moments" || v.phase === "cut" ? v.p : 1 - Math.exp(-(now - v.since) / 1000 / secs[i]!);
  const total = secs.reduce((a, b) => a + b, 0);
  const left = secs.slice(i + 1).reduce((a, b) => a + b, 0) + secs[i]! * (1 - Math.min(1, part));
  const min = Math.ceil(left / 60);
  return { done: 1 - left / total, left: left < 50 ? "Less than a minute left" : `About ${min} ${min === 1 ? "minute" : "minutes"} left` };
}
