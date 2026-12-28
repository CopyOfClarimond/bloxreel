export type DirEvent = { t: number; kind: string; strength: number; detail: string };
/** A camera cut made while recording. hud = the game's HUD is in the picture from here on. */
export type ShotMark = { t: number; name: string; hud: boolean };
export type RecClip = { id: string; startT: number; durS: number }; // startT on the Director clock
export type MomentCut = { clipId: string; startS: number; endS: number; t: number; signals: string[]; score: number; note: string; /** Index of the protected span this cut shows. */ span?: number };
/** A stretch that must be in the video whole (a highlight, or its ordinary version). label becomes the note. */
export type ProtectedSpan = { t0: number; t1: number; label: string; score?: number; /** The note and signals also carry the events inside the cut. */ events?: boolean };

// All inner math is in integer tenths of a second, relative to the clip start.
const MIN = 20, MAX = 80, PRE = 25, POST = 30, FILL = 50, MIN_MOMENTS = 8;
const r1 = (tenths: number) => Math.round(tenths) / 10;

type Note = { at: number; text: string; keep: number };
/** "0.0s cam side; 2.5s Wins: 0 -> 1": at most 300 characters (server limit), the weakest facts go first. */
function writeNote(items: Note[]): string {
  const text = (l: Note[]) => l.map((n) => `${n.at.toFixed(1)}s ${n.text}`).join("; ");
  let list = [...items].sort((a, b) => a.at - b.at);
  while (list.length > 1 && text(list).length > 300) {
    const low = list.reduce((a, b) => (b.keep < a.keep ? b : a));
    list = list.filter((n) => n !== low);
  }
  return text(list).slice(0, 300);
}

type Ev = { rel: number; e: DirEvent };
type Span = { s: number; e: number };
type Cut = MomentCut & { abs: number };

export function buildMoments(events: DirEvent[], clips: RecClip[], opts: { max?: number; min?: number; shots?: ShotMark[]; spans?: ProtectedSpan[] } = {}): MomentCut[] {
  const fixed = opts.spans ?? [];
  // Nothing else is cut out of a protected stretch.
  const away = fixed.map((s) => [s.t0 - 0.2, s.t1 + 0.2] as const);
  const max = opts.max ?? 10;
  const all = [...events].sort((a, b) => a.t - b.t);
  events = events.filter((e) => !away.some(([a, b]) => e.t >= a && e.t <= b));
  const marks = [...(opts.shots ?? [])].sort((a, b) => a.t - b.t);
  /** Cameras inside [from, to] on the Director clock; the first one is the camera already running at `from`. */
  const cams = (from: number, to: number): Note[] => {
    const i = marks.filter((m) => m.t <= from + 0.05).length - 1;
    return marks.flatMap((m, k) => (k < i || m.t >= to - 0.1 ? [] : [{ at: Math.max(0, m.t - from), text: `cam ${m.name}${m.hud ? " hud" : ""}`, keep: 2 }]));
  };
  const usable = clips
    .map((c) => ({ ...c, D: Math.floor(c.durS * 10 + 1e-9) }))
    .filter((c) => c.D >= MIN)
    .sort((a, b) => a.startT - b.startT);

  const cuts: Cut[] = [];
  const free: { clip: (typeof usable)[number]; chunks: Span[] }[] = [];

  for (const clip of usable) {
    const evs: Ev[] = events
      .filter((e) => e.t >= clip.startT && e.t <= clip.startT + clip.durS)
      .map((e) => ({ rel: Math.min(clip.D, Math.round((e.t - clip.startT) * 10)), e }))
      .sort((a, b) => a.rel - b.rel);

    const spans: Span[] = [];
    for (const { rel } of evs) {
      const w = { s: Math.max(0, rel - PRE), e: Math.min(clip.D, rel + POST) };
      // A throw the game films itself, or a fall: the event comes at its end, so start where that camera started.
      const shot = marks.filter((m) => m.t <= clip.startT + rel / 10 - 0.3).at(-1);
      if (shot && (shot.name === "game" || shot.name === "drop")) w.s = Math.max(0, w.e - MAX, Math.min(w.s, Math.round((shot.t - clip.startT) * 10)));
      const last = spans[spans.length - 1];
      if (last && w.s <= last.e) {
        if (Math.max(last.e, w.e) - last.s <= MAX) last.e = Math.max(last.e, w.e);
        else if (w.e - last.e >= MIN) spans.push({ s: last.e, e: w.e });
      } else spans.push(w);
    }

    const made: Span[] = [];
    for (const m of spans) {
      const inside = evs.filter((x) => x.rel >= m.s && x.rel <= m.e);
      if (!inside.length) continue; // its event already sits in the previous moment
      made.push(m);
      const signals = [...new Set(inside.map((x) => x.e.kind))];
      const top = inside.reduce((a, b) => (b.e.strength > a.e.strength ? b : a));
      let score = Math.min(1, Math.max(...inside.map((x) => x.e.strength)) + 0.1 * (signals.length - 1));
      if (signals.every((k) => k === "action")) score = Math.min(score, 0.4);
      const seen = new Set<string>();
      const from = clip.startT + m.s / 10;
      const note = writeNote([
        ...cams(from, clip.startT + m.e / 10),
        ...inside.filter((x) => !seen.has(x.e.detail) && seen.add(x.e.detail)).map((x) => ({ at: (x.rel - m.s) / 10, text: x.e.detail, keep: x.e.strength })),
      ]);
      cuts.push({
        clipId: clip.id, startS: r1(m.s), endS: r1(m.e), t: r1(clip.startT * 10 + top.rel),
        signals, score: Math.round(score * 100) / 100, note, abs: clip.startT + m.s / 10,
      });
    }

    fixed.forEach((sp, k) => {
      const a = Math.round(Math.max(0, sp.t0 - clip.startT) * 10), b = Math.min(clip.D, Math.round((sp.t1 - clip.startT) * 10));
      if (b - a < MIN || sp.t0 < clip.startT - 1 || sp.t0 > clip.startT + clip.durS) return;
      const parts = Math.ceil((b - a) / MAX), size = (b - a) / parts;
      for (let i = 0; i < parts; i++) {
        const s = Math.round(a + i * size), e = Math.round(a + (i + 1) * size);
        made.push({ s, e });
        const from = clip.startT + s / 10, to = clip.startT + e / 10;
        const inside = sp.events ? all.filter((x) => x.t >= from && x.t <= to) : [];
        const seen = new Set<string>();
        cuts.push({
          clipId: clip.id, startS: r1(s), endS: r1(e), t: r1(clip.startT * 10 + s), signals: sp.events ? [...new Set(inside.map((x) => x.kind))] : ["rarity_popup"], score: sp.score ?? 1, span: k, abs: from,
          note: writeNote([
            { at: 0, text: `${sp.label}${parts > 1 ? ` (part ${i + 1} of ${parts})` : ""}`, keep: 9 }, ...cams(from, to),
            ...inside.filter((x) => !seen.has(x.detail) && seen.add(x.detail)).map((x) => ({ at: x.t - from, text: x.detail, keep: x.strength })),
          ]),
        });
      }
    });
    made.sort((x, y) => x.s - y.s);

    // uncovered parts, cut into 5 s windows (a shorter rest is kept when it is at least 2 s)
    const chunks: Span[] = [];
    let at = 0;
    for (const m of [...made, { s: clip.D, e: clip.D }]) {
      for (let s = at; m.s - s >= MIN; s += FILL) chunks.push({ s, e: Math.min(s + FILL, m.s) });
      at = Math.max(at, m.e);
    }
    free.push({ clip, chunks });
  }

  // filler: round-robin over the clips, evenly spaced inside each clip
  const quota = free.map(() => 0);
  let need = (opts.min ?? MIN_MOMENTS) - cuts.length;
  for (let progress = true; need > 0 && progress; ) {
    progress = false;
    free.forEach((f, i) => {
      if (need > 0 && quota[i] < f.chunks.length) { quota[i]++; need--; progress = true; }
    });
  }
  free.forEach((f, i) => {
    for (let j = 0; j < quota[i]; j++) {
      const m = f.chunks[Math.floor(((j + 0.5) * f.chunks.length) / quota[i])];
      cuts.push({
        clipId: f.clip.id, startS: r1(m.s), endS: r1(m.e), t: r1(f.clip.startT * 10 + (m.s + m.e) / 2),
        signals: [], score: 0.1, note: writeNote([{ at: 0, text: "gameplay", keep: 0 }, ...cams(f.clip.startT + m.s / 10, f.clip.startT + m.e / 10)]).replace(/^0\.0s gameplay$/, "gameplay"), abs: f.clip.startT + m.s / 10,
      });
    }
  });

  return cuts
    // protected cuts first: a planned shot scores under a strong free moment and must not be the one that goes
    .sort((a, b) => Number(b.span !== undefined) - Number(a.span !== undefined) || b.score - a.score || a.abs - b.abs)
    .slice(0, Math.max(max, fixed.length ? cuts.filter((c) => c.span !== undefined).length : 0))
    .sort((a, b) => a.abs - b.abs)
    .map(({ abs: _abs, ...c }) => c);
}
