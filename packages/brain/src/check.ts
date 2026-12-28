import { badWords, LINE_TARGET, PREMISE_MAX, readS, shownS, STORY_SECONDS, type LineRole, type SfxId } from "@bloxreel/shared";
import { BANNED } from "./prompts/writer";

/** What the writer returns: moment aliases (m1...) and evidence ids instead of database ids. */
export type Draft = {
  format: string;
  story: { goal: string; obstacle: string; result: string };
  premise: { text: string; evidence: string[] };
  shots: { moment: string; startS: number; endS: number; speed: number; frame: string; focusX: number; focusY: number; zoom: number; freezeEndS: number }[];
  lines: { text: string; atS: number; durS: number; role: LineRole; evidence: string[] }[];
  resultAtS: number;
  dipAtS: number;
  sfx: { atS: number; id: SfxId }[];
  otherPremises: { text: string; evidence: string[] }[];
  counters: { label: string; unit: string; from: number; to: number; atS: number; durS: number; evidence: string[] }[];
  energy: "low" | "mid" | "high";
};

/** evidence: id -> its text ("" for a frame). moments: alias -> clip length. */
export type CheckCtx = { evidence: Map<string, string>; moments: Map<string, number>; recentPremises: string[];
  /** Log line id -> second in its moment. Only for recordings without camera cuts of our own. */
  times?: Map<string, number>;
  /** Moment -> seconds where the game's own camera (a cooking view, a cutscene) ends. */
  camEnds?: Map<string, number[]> };

/** Seconds of empty picture allowed before something appears. */
const LEAD_S = 0.25;
const r2 = (x: number) => Math.round(x * 100) / 100;
const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);
export const draftLength = (d: Pick<Draft, "shots">) => d.shots.reduce((n, s) => n + shownS(s as never), 0);

/** The model sometimes adds a name to an id ("m2 burger wrap"): keep the known leading id. */
export const bareId = (id: string, lead: RegExp, known: ReadonlyMap<string, unknown>) => {
  const short = lead.exec(id)?.[0];
  return !known.has(id) && short && known.has(short) ? short : id;
};

/** Repairs the small arithmetic slips that are not worth a second call. Anything bigger is left for checkDraft. */
export function tidyDraft(d: Draft, ctx: CheckCtx): Draft {
  const proof = <T extends { evidence: string[] }>(x: T): T => ({ ...x, evidence: x.evidence.map((e) => bareId(e, /^(m\d+(\.[ef]\d+)?|[sc]\d+|p1)\b/, ctx.evidence)) });
  const shots = d.shots.map((s) => {
    const moment = bareId(s.moment, /^m\d+\b/, ctx.moments);
    const max = ctx.moments.get(moment);
    const endS = max !== undefined && s.endS > max && s.endS <= max + 0.3 ? max : s.endS;
    // The thing the shot is about arrives late: start just before it, same length, so nobody looks at an empty table.
    const first = Math.min(...[...(ctx.times ?? [])].filter(([id]) => id.startsWith(`${moment}.`)).map(([, t]) => t));
    const late = first - LEAD_S - Math.max(0, s.startS);
    const by = late > 0 && late <= 1 && first < endS ? Math.min(late, Math.max(0, (max ?? endS) - endS)) : 0;
    return { ...s, moment, startS: r2(Math.max(0, s.startS) + by), endS: r2(endS + by), focusX: clamp(s.focusX, 0, 1), focusY: clamp(s.focusY, 0, 1), zoom: clamp(s.zoom, 1, 1.6), freezeEndS: clamp(s.freezeEndS, 0, 1) };
  });
  // The ending stays on the finished thing: when the game's camera lets go, hold the last picture instead of showing the room after it.
  const last = shots[shots.length - 1];
  const camEnd = last && ctx.camEnds?.get(last.moment)?.find((t) => t >= last.startS + 0.6 && t < last.endS);
  if (last && camEnd !== undefined) {
    const endS = r2(camEnd - 0.1);
    last.freezeEndS = r2(clamp(last.freezeEndS + (last.endS - endS) / last.speed, 0, 1));
    last.endS = endS;
  }
  let total = draftLength({ shots });
  const lines = [...d.lines].map((l) => ({ ...proof(l), text: l.text.trim() })).sort((a, b) => a.atS - b.atS);
  const firstAt = readS(d.premise.text) - 0.05;
  if (lines[0] && lines[0].atS < firstAt && lines[0].atS > firstAt - 0.8) lines[0].atS = r2(firstAt + 0.05);
  for (const l of lines) if (l.role === "result" && l.atS < d.resultAtS && l.atS > d.resultAtS - 1.6) l.atS = r2(d.resultAtS);
  // The last line needs time: hold the last picture a little longer (at most 1 s).
  const end = lines[lines.length - 1], tail = shots[shots.length - 1];
  const short = end ? end.atS + readS(end.text) - total : 0;
  if (tail && short > 0 && !shots.some((x) => x !== tail && x.freezeEndS > 0)) {
    tail.freezeEndS = r2(clamp(tail.freezeEndS + short, 0, 1));
    total = draftLength({ shots });
  }
  // Too little room before the next line: start earlier, back to front, as far as the line before it allows.
  for (let i = lines.length - 2; i >= 0; i--) {
    const l = lines[i]!, next = lines[i + 1]!;
    const until = next.role === "result" ? next.atS - 1.05 : next.atS;
    const floor = i ? lines[i - 1]!.atS + readS(lines[i - 1]!.text) : firstAt + 0.05;
    if (l.role !== "result" && until - l.atS < readS(l.text)) l.atS = r2(Math.max(Math.min(l.atS, until - readS(l.text)), Math.min(floor, l.atS)));
  }
  lines.forEach((l, i) => {
    // Into the gap before the next line (or the end) if it is too short to read; out of the next line if it runs over.
    const next = lines[i + 1];
    const room = (next ? (next.role === "result" ? next.atS - 1.05 : next.atS) : total) - l.atS;
    l.durS = r2(Math.min(Math.max(l.durS, readS(l.text)), Math.max(room, 0)));
  });
  const sfx = d.sfx.filter((s) => s.atS >= 0 && s.atS < total).map((s) => ({ ...s, atS: r2(s.atS) }));
  // The first 3 seconds decide who stays: they never pass without a sound.
  if (!sfx.some((s) => s.atS <= 3)) sfx.unshift({ atS: 0, id: "hit" });
  return {
    ...d, shots, lines,
    premise: { ...proof(d.premise), text: d.premise.text.trim() },
    otherPremises: d.otherPremises.map(proof),
    sfx: sfx.slice(0, 14),
    counters: d.counters.map((c) => ({ ...proof(c), atS: r2(Math.max(0, c.atS)), durS: r2(clamp(Math.min(c.durS, total - c.atS), 0, 8)) })).filter((c) => c.durS >= 0.8).slice(0, 2),
  };
}

const plain = (s: string) => ` ${s.toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
/** The phrases of a list that a text contains, without case or punctuation. */
export const saysAny = (text: string, phrases: readonly string[]) => phrases.filter((p) => plain(text).includes(` ${p} `));
const PROVABLE: readonly string[] = BANNED.named;
const ALWAYS = Object.entries(BANNED).flatMap(([k, v]) => (k === "named" ? [] : [...v]));
export const bannedIn = (text: string, shown = ""): string[] => [
  ...saysAny(text, ALWAYS),
  ...PROVABLE.filter((p) => plain(text).includes(` ${p} `) && !plain(shown).includes(` ${p} `)),
];

/** "1,200" -> "1200", "2.50" -> "2.5", "4.5K" -> "4.5k". "160 m" is a distance, not 160 million. */
export const numbersIn = (text: string): string[] =>
  [...text.matchAll(/(\d[\d,]*(?:\.\d+)?)(?:([KMBTkmbt])\b|\s([KMBT]|million|billion|trillion)\b)?/g)].map((m) => `${Number(m[1]!.replace(/,/g, ""))}${(m[2] ?? m[3] ?? "").slice(0, 1).toLowerCase()}`);

/** "4.5k" -> 4500. */
export const amount = (x: string) => Number.parseFloat(x) * ({ k: 1e3, m: 1e6, b: 1e9, t: 1e12 }[x.slice(-1)] ?? 1);

const PERSON = /\b(i|i'm|i've|i'll|me|my|mine|we|we're|our|us)\b/i;

/** Every rule that code can judge. An empty list means the draft may go to the critic. */
export function checkDraft(d: Draft, ctx: CheckCtx): string[] {
  const out: string[] = [];
  const total = draftLength(d);
  const all = [{ ...d.premise, what: `premise "${d.premise.text}"` }, ...d.lines.map((l) => ({ ...l, what: `line "${l.text}"` }))];

  if (!d.premise.text) out.push("the premise is empty");
  for (const text of [d.premise.text, ...d.lines.map((l) => l.text), ...d.counters.map((c) => `${c.label} ${c.unit}`.trim())]) {
    const bad = badWords(text);
    if (bad) out.push(`"${text}": not allowed in a video (${bad})`);
  }
  if (d.premise.text.length > PREMISE_MAX) out.push(`the premise has ${d.premise.text.length} characters; the limit is ${PREMISE_MAX}`);
  if (ctx.recentPremises.some((p) => plain(p) === plain(d.premise.text))) out.push("the premise was already used for this game");
  if (d.lines.length < 3 || d.lines.length > 7) out.push(`${d.lines.length} lines; write 4 to 7`);

  const shown = [...ctx.evidence.values()].join(" ");
  for (const t of all) {
    const unknown = t.evidence.filter((e) => !ctx.evidence.has(e));
    if (unknown.length) out.push(`${t.what}: evidence ${unknown.join(", ")} does not exist`);
    if (!t.evidence.length) out.push(`${t.what}: no evidence listed`);
    const proven = new Set(numbersIn(t.evidence.map((e) => ctx.evidence.get(e) ?? "").join(" ; ")));
    // "99,999,946 to go" is the difference of two measured numbers
    const values = [...proven].map(amount), gap = (x: string) => values.some((a) => values.some((b) => a - b === amount(x)));
    const loose = numbersIn(t.text).filter((x) => !proven.has(x) && !values.includes(amount(x)) && !gap(x));
    // A number that is only on screen ("172 m") is fine when a picture is named: the critic then reads that picture.
    if (loose.length && !t.evidence.some((e) => ctx.evidence.get(e) === "")) out.push(`${t.what}: the number ${loose.join(", ")} is not in the text of its evidence`);
    for (const b of bannedIn(t.text, shown)) out.push(`${t.what}: banned wording "${b}"`);
    if (PERSON.test(t.text)) out.push(`${t.what}: an automated character plays, so no I, we or my`);
    if (/\p{Extended_Pictographic}/u.test(t.text)) out.push(`${t.what}: no emoji`);
    if (/[A-Z]{2}/.test(t.text) && t.text === t.text.toUpperCase() && t.text.trim().includes(" ")) out.push(`${t.what}: no all-caps sentences`);
  }
  if (all.map((t) => t.text).join("").split("!").length > 2) out.push("more than one exclamation mark");

  d.shots.forEach((s, i) => {
    const max = ctx.moments.get(s.moment);
    const what = `shot ${i + 1} (${s.moment} ${s.startS}-${s.endS})`;
    if (max === undefined) out.push(`${what}: that moment does not exist`);
    else if (s.startS < 0 || s.endS - s.startS < 0.5 || s.endS > max + 0.01) out.push(`${what}: must be at least 0.5 s long and inside 0-${max}`);
    if (s.endS - s.startS > 8) out.push(`${what}: longer than 8 s`);
  });
  for (const c of d.counters) {
    const values = numbersIn(c.evidence.map((e) => ctx.evidence.get(e) ?? "").join(" ; ")).map(amount);
    if (![c.from, c.to].every((v) => Number.isInteger(v) && v >= 0 && v <= 9_999_999 && values.includes(v))) out.push(`counter ${c.label || c.unit}: ${c.from} and ${c.to} must be whole numbers from its evidence`);
  }
  if (d.shots.length && total / d.shots.length > 3) out.push(`${d.shots.length} shots for ${total.toFixed(1)} s is too slow; cut more often`);
  if (d.shots.filter((s) => s.frame === "wide").length > 1) out.push('use frame "wide" at most once');
  if (d.shots.filter((s) => s.speed === 0.5).length > 1) out.push("slow motion is for one moment only");
  if (d.shots.filter((s) => s.freezeEndS > 0).length > 1) out.push("a freeze is for one moment only");
  if (total < STORY_SECONDS.min || total > STORY_SECONDS.max) out.push(`the shots add up to ${total.toFixed(1)} s; stay between ${STORY_SECONDS.min} and ${STORY_SECONDS.max}`);

  d.lines.forEach((l, i) => {
    const what = `line "${l.text}"`;
    if (!l.text || l.text.length > LINE_TARGET + 2) out.push(`${what}: ${l.text.length} characters; the limit is ${LINE_TARGET}`);
    if (l.durS < readS(l.text) * 0.82) out.push(`${what}: ${l.durS} s is too short to read; it needs ${readS(l.text).toFixed(1)} s`);
    if (l.atS + l.durS > total + 0.05) out.push(`${what}: runs past the end of the video (${total.toFixed(1)} s)`);
    if (d.lines[i + 1] && l.atS + l.durS > d.lines[i + 1]!.atS + 0.01) out.push(`${what}: overlaps the next line`);
    // A line about a logged event belongs over that event's pictures.
    if (l.evidence.some((e) => ctx.times?.has(e))) {
      const from = new Set(l.evidence.map((e) => e.split(".")[0]));
      let t = 0, over = 0;
      for (const s of d.shots) {
        const end = t + shownS(s as never);
        if (from.has(s.moment)) over += Math.max(0, Math.min(end, l.atS + l.durS) - Math.max(t, l.atS));
        t = end;
      }
      if (over < l.durS * 0.4) out.push(`${what}: most of it plays over another moment; put it over a shot of ${[...from].join(" or ")}, or make that shot longer`);
    }
    if (l.role === "result" && l.atS < d.resultAtS - 0.1) out.push(`${what}: tells the result before the picture does (${d.resultAtS} s)`);
  });
  if (d.lines[0] && d.lines[0].atS < readS(d.premise.text) - 0.1) out.push(`the first line starts before the premise can be read (${readS(d.premise.text).toFixed(1)} s)`);

  if (d.resultAtS < total * 0.7 || d.resultAtS > total - 0.5) out.push(`the result is at ${d.resultAtS} s of ${total.toFixed(1)} s; it belongs in the last quarter`);
  if (d.lines.some((l) => l.atS < d.resultAtS - 0.1 && l.atS + l.durS > d.resultAtS - 1)) out.push("leave a gap without text of about 1.5 s just before the result");
  return out;
}

/**
 * A good story must not die on one bad line: drops middle lines that break a rule, while a story is left.
 * Null when the problem is the premise, the result or the shots; then the writer has to fix it.
 */
export function salvage(d: Draft, ctx: CheckCtx, alsoBad: readonly string[] = []): Draft | null {
  const bad0 = (text: string) => alsoBad.some((b) => b.includes(text));
  const noCounter = { ...d, counters: d.counters.filter((c) => !alsoBad.some((b) => /^counter/i.test(b)) && !checkDraft({ ...d, counters: [c] }, ctx).some((b) => b.startsWith("counter "))) };
  let cur = noCounter;
  for (let n = 0; n <= d.lines.length; n++) {
    const bad = checkDraft(cur, ctx);
    const i = cur.lines.findIndex((l) => l.role !== "result" && (bad0(l.text) || bad.some((b) => b.startsWith(`line "${l.text}"`))));
    if (i < 0) {
      if (!bad.length) return cur;
      const gap = bad.every((b) => b.startsWith("leave a gap")) ? cur.lines.reduce((k, l, j) => (l.role !== "result" && l.atS < cur.resultAtS ? j : k), -1) : -1;
      if (gap < 0 || cur.lines.length <= 3) return null;
      cur = tidyDraft({ ...cur, lines: cur.lines.filter((_, k) => k !== gap) }, ctx);
      continue;
    }
    if (cur.lines.length <= 3) return null;
    cur = tidyDraft({ ...cur, lines: cur.lines.filter((_, k) => k !== i) }, ctx);
  }
  return null;
}

/** Numbers in the text that no log line proves, with the pictures they were read from. */
export function readFromPictures(d: Draft, ctx: CheckCtx): string[] {
  return [d.premise, ...d.lines].flatMap((t) => {
    const proven = new Set(numbersIn(t.evidence.map((e) => ctx.evidence.get(e) ?? "").join(" ; ")));
    const loose = numbersIn(t.text).filter((x) => !proven.has(x));
    const pics = t.evidence.filter((e) => ctx.evidence.get(e) === "");
    return loose.length && pics.length ? [`"${t.text}": ${loose.join(", ")} in ${pics.join(" or ")}`] : [];
  });
}
