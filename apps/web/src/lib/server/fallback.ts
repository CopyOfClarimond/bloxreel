import { LINE_MAX, PREMISE_MAX, STORY_SECONDS, parseRecipe, readS, shownS, type FormatId, type LineRole, type Recipe, type SfxId, type Shot } from "@bloxreel/shared";
import { parseNote, type StatFact } from "@bloxreel/brain";
import { rareRecipe } from "./rare";
import type { MomentRow } from "./recipe";

// The edit without AI: a small story told only with what was measured in the game, cut on the camera changes of the recording.

const round1 = (x: number) => Math.round(x * 10) / 10;
/** "SkippingLevel" -> "skipping level". */
const label = (name: string) => name.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/\s+/g, " ").trim().toLowerCase();
const MULT: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 };
const toNumber = (v: string) => Number.parseFloat(v.replace(/[,$]/g, "")) * (MULT[v.trim().slice(-1).toLowerCase()] ?? 1);
const whole = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });

/** A stretch of one camera. fact = the thing that happens in it. */
type Seg = { id: string; base: number; order: number; a: number; b: number; cam: string; hud: boolean };
type Happening = { order: number; id: string; base: number; t: number; text: string };
const EDGE = 0.08; // stay clear of the recording's own cut

function read(moments: MomentRow[]): { segs: Seg[]; log: Happening[] } {
  const segs: Seg[] = [], log: Happening[] = [];
  moments.forEach((m, order) => {
    const len = m.end_s - m.start_s;
    if (len < 0.5) return;
    const notes = parseNote(m.note ?? undefined).filter((e) => e.t < len);
    const cams = notes.flatMap((e) => { const c = /^cam (\w+)( hud)?$/.exec(e.text); return c ? [{ t: e.t, cam: c[1]!, hud: c[1] !== "game" && (!!c[2] || c[1] === "play") }] : []; });
    if (!cams.length) for (let t = 0; t < len; t += 2.4) cams.push({ t, cam: "", hud: false });
    cams.forEach((c, i) => {
      const a = i ? c.t + EDGE : c.t, b = cams[i + 1] ? cams[i + 1]!.t - EDGE : len;
      if (b - a >= 0.45) segs.push({ id: m.id, base: m.start_s, order, a, b, cam: c.cam, hud: c.hud });
    });
    for (const e of notes) if (!/^(cam |gameplay$)/.test(e.text)) log.push({ order, id: m.id, base: m.start_s, t: e.t, text: e.text });
  });
  return { segs, log };
}

type Stat = { name: string; from: number; to: number; fromText: string; toText: string };
/** The number that says the most: grew a lot, has a short plain name, and is not just a level. */
function bestStat(facts: StatFact[], log: Happening[]): Stat | undefined {
  const all = [...facts, ...log.flatMap((e) => { const n = /^(.{1,24}): (\d\S*) -> (\d\S*)$/.exec(e.text); return n && !/^distance$/i.test(n[1]!) ? [{ name: n[1]!, from: n[2]!, to: n[3]! }] : []; })];
  return all.map((f): Stat => ({ name: label(f.name), from: toNumber(f.from), to: toNumber(f.to), fromText: f.from, toText: f.to }))
    .filter((s) => Number.isFinite(s.from) && Number.isFinite(s.to) && s.to > s.from && s.to >= 2 && s.name.length >= 2 && s.name.length <= 12 && !/\d|^get /.test(s.name))
    .sort((a, b) => weight(b) - weight(a))[0];
}
const weight = (s: Stat) => Math.log10(1 + s.to) - Math.log10(1 + s.from) - (s.name.includes("level") ? 1 : 0);

type Scene = { segs: Seg[]; cutS: number; minS: number; text?: string; role?: LineRole; sfx?: SfxId; sfxAt?: number; counter?: NonNullable<Recipe["counters"]>[number]; proof?: string; payoff?: boolean };

export function fallbackRecipe(moments: MomentRow[], gameName: string, videoType: Recipe["videoType"] = "gameplay_highlight", facts: StatFact[] = [], recent: string[] = []): Recipe {
  const { segs, log } = read(moments);
  if (!segs.length) throw new Error("no usable clips");
  // Same footage, same story; other footage, other wording.
  let seed = [...moments.map((m) => m.id).join("")].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  const pick = <T,>(list: readonly T[]): T => { seed = (seed * 1103515245 + 12345) >>> 0; return list[(seed >>> 16) % list.length]!; };

  // A rare moment beats every other story. Too little of it on film (under 12 s): the usual story then.
  try { const rare = rareRecipe(moments, gameName, videoType, recent, pick); if (rare) return rare; } catch { /* not enough footage */ }

  const find = (re: RegExp) => { for (const e of log) { const m = re.exec(e.text); if (m) return { ...e, m }; } return undefined; };
  const free = new Set(segs);
  // The camera that shows the event; if that one is a sliver or a menu, the next one after it.
  const near = (e: Happening) => {
    const here = segs.filter((s) => s.id === e.id && e.t < s.b);
    return here.find((s) => !s.hud && s.b - Math.max(s.a, e.t) >= 0.6) ?? here[0];
  };
  const after = (e: Happening, n: number, skipHud = true) => segs.filter((s) => free.has(s) && !key.has(s) && !(skipHud && s.hud) && (s.order > e.order || (s.order === e.order && s.b > e.t))).slice(0, n);
  const pretty = (list: Seg[], cams: string[]) => [...list].sort((x, y) => rank(x, cams) - rank(y, cams));
  const rank = (s: Seg, cams: string[]) => (s.hud ? 100 : 0) + (cams.indexOf(s.cam) + 1 || 50);

  const stat = bestStat(facts, log);
  const dream = find(/^sees (.+)$/);
  const giant = dream && /^(.*), (\d+(?:\.\d)?) times his size$/.exec(dream.m[1]!);
  const priceText = dream && !giant ? /\d[\d,.]*\s?[KMBT]?/i.exec(dream.m[1]!)?.[0].trim() : undefined;
  const ask = find(/^game asks: .*?\((\d+)\s*\/\s*(\d+)\)/);
  const no = find(/^game says: (.+)$/) ?? find(/^tries (.+)$/);
  const easy = find(/^goes to (.+) instead$/);
  const ledge = find(/^(looks down a big drop|walks off an edge)$/);
  const fell = find(/^fell (\d+) studs$/) ?? find(/^died$/);
  const far = find(/^Distance: 0 -> (\d[\d.,]*[KMB]?) (\w+)$/);
  const dance = find(/^he does the (\w+) emote$/);
  // The number the sign talks about, even when it never moved: "500x Power" and Power: 0.
  const stuck = !stat && dream ? facts.map((f) => ({ name: label(f.name), v: f.to })).find((f) => f.name.length > 2 && /^\d/.test(f.v) && dream.m[1]!.toLowerCase().includes(f.name)) : undefined;
  const what = stat?.name ?? stuck?.name ?? "";
  const scenes: Scene[] = [];
  // The cameras that show the key events are kept for them.
  // The height of a fall is known when he lands; the picture of it is the camera at the edge before that.
  const fallSeg = fell && near(fell) ? segs.filter((x) => x.cam === "drop" && x.order <= fell.order && x.order >= fell.order - 1).at(-1) ?? near(fell)! : undefined;
  const brink = ledge ? (near(ledge) === fallSeg ? segs[segs.indexOf(fallSeg!) - 1] : near(ledge)) : undefined;
  const key = new Set<Seg>([dream, no, easy, ledge, fell, far, dance].flatMap((e) => (e && near(e) ? [near(e)!] : [])).concat(fallSeg ?? [], brink ?? []));
  /** Same camera twice in a row looks like a mistake: skip it while there is other footage. */
  const vary = (list: Seg[]) => { const l = list.filter((s, i) => !i || s.cam === "" || s.cam !== list[i - 1]!.cam); return l.length >= 3 ? l : list; };
  const take = (list: Seg[]) => { list.forEach((s) => free.delete(s)); return list; };
  const scene = (s: Scene) => { if (s.segs.length) { take(s.segs); scenes.push(s); } };

  // ---- the premise
  const name = gameName.trim() || "Roblox";
  // Every way this footage can be told; which one is used changes from video to video.
  type Angle = { format: FormatId; weight: number; open: "thing" | "action" | "face"; hooks: string[]; proof: string[] };
  const angles: Angle[] = [];
  // The distance is final when the flight is over, so the flight is the game camera before that moment.
  const spectacle = far ? segs.filter((s) => s.cam === "game" && s.order === far.order && s.a <= far.t && s.b - s.a >= 1.2).at(-1) ?? near(far) : segs.filter((s) => s.cam === "game" && s.b - s.a >= 1.4).at(-1);
  if (fell) angles.push({ format: "physics-fail", weight: 5, open: ledge ? "face" : "action", proof: [fell.text], hooks: [...(ledge ? ["This noob found a cliff", "One small step for a noob", "Nobody told him about the edge"] : ["Walking is hard", "This noob vs gravity"]), ...(fell.m[1] ? [`${fell.m[1]} studs is a long way down`] : [])] });
  if (giant) angles.push({ format: "challenge", weight: 4, open: "thing", proof: [dream!.text], hooks: [`This guy is ${giant[2]}x his size`, `${giant[2]}x bigger. Bad idea.`, "Wrong guy to bother"] });
  if (stat && priceText && toNumber(priceText) > stat.from) angles.push({ format: "progression", weight: 4, open: "thing", proof: [dream!.text, `${what}: ${stat.fromText}`], hooks: [`He needs ${priceText}. He has ${stat.fromText}.`, `${stat.fromText} of ${priceText}. How hard can it be`, `${priceText} to get in. He has ${stat.fromText}.`] });
  if (stuck && priceText) angles.push({ format: "challenge", weight: 4, open: "thing", proof: [dream!.text, `${what}: ${stuck.v}`], hooks: [`${dream!.m[1]}. He has ${stuck.v}.`, `He has ${stuck.v} ${what}. He wants this.`] });
  else if (dream && !giant && dream.m[1]!.length <= 18) angles.push({ format: "challenge", weight: 2, open: "thing", proof: [dream.text], hooks: [`He wants the ${dream.m[1]}`, `${dream.m[1]}. For this guy?`] });
  if (stat) angles.push({ format: "progression", weight: 3, open: spectacle ? "action" : "face", proof: [`${what}: ${stat.fromText}`], hooks: stat.from === 0 ? [`Zero ${what}. Big dreams.`, `This noob has 0 ${what}`, `Brand new. ${stat.fromText} ${what}.`] : [`He has ${stat.fromText} ${what}. He wants more.`, `${stat.fromText} ${what} is not enough`] });
  if (far && stat) angles.push({ format: "challenge", weight: 4, open: "face", proof: [far.text, `${what}: ${stat.toText}`], hooks: ["How far can a noob go?", `One shot. ${stat.toText} ${what}.`, "All that work for one shot"] });
  if (spectacle) key.add(spectacle);
  // Nothing was measured, but he was filmed walking around: then the joke is that there is no plan. Attitude only, no claims.
  const idle = !angles.length && segs.some((s) => s.cam && s.cam !== "play");
  const bits = idle ? pick([
    { hooks: ["This noob has no plan", "No plan. Just legs."], lines: ["Nice walk, though.", "Where to?", "No idea."], end: "Respect the confidence." },
    { hooks: ["Nobody gave him a map", "He did not ask for help"], lines: ["So he just walks.", "Looks confident.", "He is not."], end: "Great walk. Zero progress." },
    { hooks: ["First day as a noob", "New here. Very new."], lines: ["Step one: walk.", "Step two...", "More walking."], end: "He is a natural." },
  ]) : undefined;
  if (bits) angles.push({ format: "satisfying-loop", weight: 1, open: "face", proof: [], hooks: bits.hooks });
  const said = new Set(recent.map((r) => r.trim().toLowerCase()));
  const open = angles.map((x) => ({ ...x, hooks: x.hooks.filter((h) => h.length <= PREMISE_MAX && !said.has(h.toLowerCase())) })).filter((x) => x.hooks.length);
  const angle = open.length ? pick(open.flatMap((x) => Array.from({ length: x.weight }, () => x))) : undefined;
  const format: FormatId = angle?.format ?? "satisfying-loop";
  const hook = angle ? pick(angle.hooks) : name.length > PREMISE_MAX ? name.slice(0, PREMISE_MAX).replace(/\s+\S*$/, "") : name;
  const hookProof = angle?.proof ?? [];
  let ending = "";

  // The first uneventful clip is often the loading screen: it opens the video only when there is nothing else.
  const calm = (s: Seg) => s.order === 0 && segs.some((x) => x.order > 0) && !log.some((e) => e.order === 0);
  // The closing shot is kept from the start: after the big moment, or late; without any story the moment that scored best.
  const top = [...moments].sort((x, y) => (y.heuristic_score ?? 0) - (x.heuristic_score ?? 0))[0]!;
  const nice = segs.filter((s) => !s.hud && !key.has(s) && s !== spectacle && !calm(s));
  const big = fallSeg ?? spectacle;
  const later = big ? nice.filter((s) => s.order > big.order || (s.order === big.order && s.a >= big.b)) : [];
  const from = !angle && nice.some((s) => s.id === top.id) ? nice.filter((s) => s.id === top.id) : later.length ? later.slice(0, 4) : nice.slice(-4);
  const roomy = from.filter((s) => s.b - s.a >= 1.6);
  const closing = pretty(roomy.length ? roomy : from, ["chase", "side", "hero", "push", "wide", "top"])[0] ?? segs.at(-1)!;
  if (segs.length > 1) take([closing]);
  const faces = () => pretty([...free].filter((s) => !calm(s) && !key.has(s) && s !== spectacle), ["hero", "push", "chase", "side"]).slice(0, 1);
  if (angle?.open === "thing" && near(dream!)) scene({ segs: [near(dream!)!], cutS: 2.5, minS: 1.8, sfx: "hit", sfxAt: 0 });
  else if (angle?.open === "action" && spectacle && spectacle.b - spectacle.a > 3.4) {
    // a taste of the big moment, not its end
    scenes.push({ segs: [{ ...spectacle, b: spectacle.a + 1.5 }], cutS: 1.5, minS: 1.4, sfx: "hit", sfxAt: 0 });
    spectacle.a += 1.5;
  } else scene({ segs: faces(), cutS: 2.2, minS: 1.7, sfx: "hit", sfxAt: 0 });
  if (angle?.open !== "thing" && dream && near(dream) && priceText) {
    scene({ segs: [near(dream)!], cutS: 2.4, minS: 1.5, text: giant ? undefined : pick([`${priceText}. That is the goal.`, "He wants that one."]), role: "goal", sfx: "pop", proof: dream.text });
  }

  // ---- the problem
  const refused = !!no && /^game says/.test(no.text);
  // A refusal is best seen on the game's own screen: the menu that says it.
  const menu = no && refused ? segs.find((s) => s.id === no.id && s.hud && no.t >= s.a - 0.15 && no.t < s.b && s.b - s.a >= 0.9) : undefined;
  const noSeg = menu ?? (no && near(no));
  if (no && noSeg && free.has(noSeg)) {
    const quote = `"${no.m[1]}"`;
    const text = menu ? pick(["So, no.", "Denied.", "Nope. Locked.".slice(0, /lock/i.test(quote) ? 13 : 5)]) : refused && quote.length <= 30 ? quote : pick(["Nope. Not yet.", "Nothing happened.", "It ignored him."]);
    scene({ segs: [noSeg], cutS: 2.2, minS: 1.4, text, role: "obstacle", sfx: "bonk", proof: no.text });
  }
  if (ask && !priceText) scene({ segs: after(ask, 1), cutS: 2, minS: 1.4, text: `It wants ${ask.m[2]}. He has ${ask.m[1]}.`, role: "obstacle", sfx: "bonk", proof: ask.text });

  if (easy && near(easy) && free.has(near(easy)!)) {
    const text = `So: ${easy.m[1]!.toLowerCase()}. Sad.`;
    scene({ segs: [near(easy)!], cutS: 1.8, minS: 1.4, text: text.length <= 30 ? text : "So he takes the baby one.", role: "attempt", sfx: "pop", proof: easy.text });
  }

  // ---- the work: fast cuts with the number climbing on top
  const first = stat && log.find((e) => new RegExp(`^${stat.name.replace(/[^a-z0-9 ]/g, ".")}: `).test(label(e.text.split(":")[0]!) + ": "));
  if (stat && first) {
    scene({ segs: after(first, 2), cutS: 1.2, minS: 1.3, text: pick(["So he gets to work.", "So he starts small.", "Fine. Practice time.", "OK. The long way."]), role: "attempt", sfx: "pop", proof: first.text });
    const work = vary(after(first, 14)).slice(0, 6);
    const ints = [stat.from, stat.to].every((n) => Number.isInteger(n) && n <= 9_999_999);
    scene({ segs: work, cutS: 0.9, minS: 3, sfx: "level", ...(ints && work.length > 1 ? { counter: { label: what.toUpperCase().slice(0, 16), unit: "", from: stat.from, to: stat.to, atS: 0, durS: 3 } } : { text: "Again. And again." , role: "attempt" as const }), proof: `${what}: ${stat.fromText} to ${stat.toText}` });
  }
  if (dance && near(dance) && free.has(near(dance)!)) {
    const d = near(dance)!;
    key.delete(d);
    take([d]);
    const verb = /dance/.test(dance.m[1]!) ? ["Nobody asked for a dance.", "He calls this training.", "Dancing already?"] : [`He does the ${dance.m[1]}. Alone.`, "Very pleased with himself."];
    scenes.push({ segs: [{ ...d, a: Math.max(d.a, dance.t) }], cutS: 2, minS: 1.4, text: pick(verb), role: "turn", sfx: "ding", proof: dance.text });
  }

  // ---- the result
  // The most spectacular thing in the footage is the payoff: the flight of the throw, the game's own cutscene.
  if (spectacle && free.has(spectacle)) {
    const d = far ? toNumber(far.m[1]!) : 0;
    const before = far ? pick(["OK. The real thing.", "Moment of truth.", "One shot."]) : undefined;
    const wind = pretty(segs.filter((s) => free.has(s) && !key.has(s) && !s.hud && s.order <= spectacle.order).slice(-3), ["hero", "side", "push"]).slice(0, 1);
    if (before && wind.length) scene({ segs: wind, cutS: 1.6, minS: 1.3, text: before, role: "turn", sfx: "riser", proof: far!.text });
    const end = far ? Math.min(spectacle.b, far.t + 0.2) : spectacle.b; // the number is final just before its event
    const a0 = Math.max(spectacle.a, end - 4.5);
    take([spectacle]);
    scenes.push({ segs: [{ ...spectacle, a: end - a0 > 1.2 ? a0 : spectacle.a }], cutS: 4.5, minS: 2, sfx: "boom", payoff: true, ...(d && Number.isInteger(d) ? { counter: { label: "", unit: far!.m[2]!, from: 0, to: d, atS: 0, durS: 3 } } : {}), proof: far?.text });
    if (far) {
      ending = pick([`${far.m[1]} ${far.m[2]}. He will take it.`, `${far.m[1]} ${far.m[2]}. Not bad, noob.`, `${far.m[1]} ${far.m[2]}. Everybody stay calm.`]);
    }
  }
  if (fell && fallSeg) {
    const looked = !!ledge && /looks/.test(ledge.text);
    if (brink && free.has(brink)) scene({ segs: [{ ...brink, a: Math.max(brink.a, brink.b - 2) }], cutS: 1.8, minS: 1.3, text: pick(looked ? ["He looks down.", "That is a long way down."] : ["He did not look down.", "The floor ends here."]), role: "obstacle", sfx: "riser", proof: ledge!.text });
    take([fallSeg]);
    const a = fallSeg.cam === "drop" ? fallSeg.a : Math.max(fallSeg.a, Math.min(fell.t - 1.8, fallSeg.b - 1.2));
    scenes.push({ segs: [{ ...fallSeg, a }], cutS: 3, minS: 1.8, text: pick(looked ? ["He jumps anyway.", "Bad idea."] : ["Oh. There he goes.", "Bye."]), role: "turn", sfx: "fail", sfxAt: 0.4, payoff: true, proof: fell.text });
    ending = fell.m[1] ? pick([`${fell.m[1]} studs. Straight down.`, "Gravity 1, noob 0.", "He is fine. Probably."]) : pick(["Gravity 1, noob 0.", "And that was his plan."]);
  }
  if (!ending && stat) {
    const left = priceText ? toNumber(priceText) - stat.to : 0;
    ending = left > 0 ? pick([`Only ${whole(left)} to go.`, `${stat.toText} of ${priceText}. Almost.`, `${stat.toText} down. ${priceText} is far.`]) : pick([`${stat.toText} ${what}. Told nobody.`, `${stat.toText} ${what}. Still a noob.`, `${stat.toText} ${what}. He is a pro now.`]);
  }
  if (!ending && stuck) ending = pick([`Still ${stuck.v} ${what}.`, `${what[0]!.toUpperCase()}${what.slice(1)}: still ${stuck.v}. Good effort.`].filter((x) => x.length <= 30));
  if (!ending && no && dream && !giant) ending = pick(["He will be back.", "Not today."]);
  if (bits) ending = bits.end;
  if (!ending && giant) ending = pick(["He said hi. That was it.", "He chose peace."]);

  // Enough footage for a valid length, then the closing shot: the latest good-looking one.
  const len = (s: Scene) => Math.max(s.minS, Math.min(s.segs.reduce((n, g) => n + Math.min(g.b - g.a, s.cutS), 0), s.minS + 1.6));
  const planned = () => scenes.reduce((n, s) => n + len(s), 0) + 2;
  const rest = () => vary(segs.filter((s) => free.has(s) && !key.has(s) && !s.hud && !calm(s)));
  // Filler stays short, and where a number never moved, that is the running gag.
  const quiet = fell && !stat && !stuck ? pick([["Everything is fine.", "Great floor. Very solid."], ["Going great so far.", "Nothing can go wrong."], ["Just a normal walk.", "Very normal. Very safe."]]) : [];
  const gags = bits ? [...bits.lines] : quiet.length ? quiet : stuck ? pick([["Power check.", `${stuck.v}.`], [`Any ${what} yet?`, "No."]]).map((g) => g.replace("Power", what[0]!.toUpperCase() + what.slice(1))) : [];
  const calmFirst = quiet.length > 0;
  let placed = 0;
  for (const want = 13; planned() < want; ) {
    const more = rest().slice(0, 2);
    if (!more.length) break;
    // before a fall the calm comes first, then the ledge and the drop in one go
    const at = calmFirst ? Math.min(1 + placed++, scenes.length) : Math.max(1, scenes.length - (scenes.at(-1)!.payoff || fell ? 1 : 0));
    const gag = gags.shift();
    take(more);
    scenes.splice(at, 0, { segs: more, cutS: 1.3, minS: 0.5, sfx: gag ? (gags.length || fell ? "pop" : "bonk") : "whoosh", text: gag, role: "attempt", proof: gag && !bits ? (stuck ? `${what}: ${stuck.v}` : fell?.text) : undefined });
  }
  scenes.push({ segs: [closing], cutS: 2, minS: ending ? readS(ending) + 0.2 : 1.6, text: ending || undefined, role: "result", sfx: scenes.some((s) => s.payoff) ? "hit" : "boom", proof: ending && !bits ? (fell ?? far)?.text ?? `${what}: ${stat?.toText ?? ""}` : undefined });

  // ---- scenes -> shots and times
  const shots: Shot[] = [], lines: Recipe["lines"] = [], sfx: Recipe["sfx"] = [], counters: NonNullable<Recipe["counters"]> = [];
  const total = () => shots.reduce((n, s) => n + shownS(s), 0);
  let resultAt = 0;
  for (const s of scenes) {
    const from = total(), need = Math.max(s.minS, s.text ? readS(s.text) + 0.15 : 0);
    let filled = 0;
    for (const g of s.segs) {
      if (filled >= need + 1.5 || total() > STORY_SECONDS.max - 6) break;
      const d = Math.min(g.b - g.a, Math.max(s.cutS, s.segs.length === 1 ? need : 0), 7);
      // The game's own camera films first person: shown wide and not pushed in, or the work is cut off.
      const own = g.cam === "game";
      shots.push({ clipId: g.id, startS: g.base + g.a, endS: g.base + g.a + d, speed: 1, frame: own ? "wide" : "fill",
        focus: g === menu ? { x: 0.565, y: 0.5, zoom: 1.1 } : { x: 0.5, y: 0.5, zoom: !own && s.role === "result" ? 1.12 : 1 } });
      filled += d;
    }
    if (!shots.length) continue;
    const end = shots.at(-1)!;
    if (filled < need && filled > 0) { // the picture ends before the text can be read: slow it down, then hold it
      const raw = end.endS - end.startS;
      if (filled + raw <= need + 0.6) { end.speed = 0.5; filled += raw; }
      if (filled < need) end.freezeEndS = Math.min(1, need - filled);
    }
    const to = total();
    if (s.payoff || (s.role === "result" && !resultAt)) resultAt = from;
    if (s.text && s.text.length <= LINE_MAX && filled > 0) lines.push({ text: s.text, atS: from + 0.05, durS: Math.min(8, Math.max(0.5, to - from - 0.1)), role: s.role ?? "attempt", evidence: s.proof ? [s.proof.slice(0, 200)] : [] });
    if (s.counter && to - from >= 1) counters.push({ ...s.counter, atS: from, durS: Math.min(8, to - from) });
    if (s.sfx && filled > 0) sfx.push({ atS: Math.min(from + (s.sfxAt ?? 0.03), to - 0.05), id: s.sfx });
  }
  // Very little footage: show it again, slower.
  for (let i = 0; total() < STORY_SECONDS.min + 0.1; i++) {
    const g = segs[i % segs.length]!;
    const d = Math.min(g.b - g.a, 3);
    shots.unshift({ clipId: g.id, startS: g.base + g.a, endS: g.base + g.a + d, speed: 0.5, frame: g.cam === "game" ? "wide" : "fill" });
    for (const x of [...lines, ...sfx, ...counters]) x.atS += d * 2;
    resultAt += d * 2;
  }
  const t = total(), inside = <T extends { atS: number }>(l: T[]) => l.filter((x) => x.atS < t - 0.3 && x.atS <= STORY_SECONDS.max);
  return parseRecipe({
    version: 2, format, hookText: hook, hookEvidence: hookProof, videoType,
    story: { goal: dream?.text ?? "", obstacle: no?.text ?? ask?.text ?? "", result: (fell ?? far)?.text ?? (stat ? `${what}: ${stat.fromText} to ${stat.toText}` : "") },
    shots, lines: inside(lines), sfx: inside(sfx).slice(0, 24), counters: inside(counters).slice(0, 3),
    music: { trackId: "auto", energy: "high", ...(resultAt > 4 ? { dipAtS: resultAt - 0.8 } : {}) },
    ending: { nameTag: name.slice(0, 60) },
    lengthS: round1(t), experimental: false, language: "en",
  });
}
