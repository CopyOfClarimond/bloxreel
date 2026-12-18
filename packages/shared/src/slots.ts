export type SlotSettings = { times: string[]; perDay: number; timezone: string };

const pad = (n: number) => String(n).padStart(2, "0");
const cache = new Map<string, Intl.DateTimeFormat>();

function dtf(tz: string) {
  let f = cache.get(tz);
  if (!f) {
    const opts = { hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" } as const;
    try {
      f = new Intl.DateTimeFormat("en-US", { ...opts, timeZone: tz });
    } catch {
      f = new Intl.DateTimeFormat("en-US", { ...opts, timeZone: "UTC" }); // a stored zone this runtime doesn't know must not break the page or autopilot
    }
    cache.set(tz, f);
  }
  return f;
}

export function zonedParts(ms: number, tz: string) {
  const p: Record<string, string> = {};
  for (const x of dtf(tz).formatToParts(ms)) p[x.type] = x.value;
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute };
}

/** Wall-clock time in `tz` to epoch ms (two passes so DST days land right). */
export function zonedToEpoch(y: number, m: number, d: number, h: number, min: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, h, min);
  const off = (t: number) => {
    const p = zonedParts(t, tz);
    return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min) - t;
  };
  return guess - off(guess - off(guess));
}

export function dayKey(ms: number, tz: string) {
  const p = zonedParts(ms, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatTime(ms: number, tz: string) {
  const { h, min } = zonedParts(ms, tz);
  return `${h % 12 || 12}:${pad(min)} ${h < 12 ? "AM" : "PM"}`;
}

function weekday(p: { y: number; m: number; d: number }) {
  return WD[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()];
}

/** "Thu 6:00 PM" */
export function formatSlot(ms: number, tz: string) {
  return `${weekday(zonedParts(ms, tz))} ${formatTime(ms, tz)}`;
}

/** "Today", "Tomorrow", "Fri 13 Dec" */
export function formatDay(ms: number, now: number, tz: string) {
  const key = dayKey(ms, tz);
  if (key === dayKey(now, tz)) return "Today";
  if (key === dayKey(now + 86_400_000, tz)) return "Tomorrow";
  const p = zonedParts(ms, tz);
  return `${weekday(p)} ${p.d} ${MO[p.m - 1]}`;
}

/**
 * Next `count` free posting slots. Fills each day's times in order, skips past or
 * taken slots, and never puts more than `perDay` videos on one day. `existing` may hold one entry per
 * post: a video's posts share one slot, so equal minutes count once.
 */
export function assignSlots(existing: number[], count: number, s: SlotSettings, now: number): number[] {
  const tz = s.timezone;
  const times = [...new Set(s.times)].sort().slice(0, Math.max(0, s.perDay));
  if (!times.length || count <= 0) return [];
  const taken = new Set(existing.map((e) => Math.floor(e / 60_000)));
  const used = new Map<string, number>();
  for (const m of taken) used.set(dayKey(m * 60_000, tz), (used.get(dayKey(m * 60_000, tz)) ?? 0) + 1);

  const today = zonedParts(now, tz);
  const out: number[] = [];
  for (let i = 0; out.length < count && i < 366; i++) {
    const b = new Date(Date.UTC(today.y, today.m - 1, today.d + i));
    const [y, m, d] = [b.getUTCFullYear(), b.getUTCMonth() + 1, b.getUTCDate()];
    let room = s.perDay - (used.get(`${y}-${pad(m)}-${pad(d)}`) ?? 0);
    for (const t of times) {
      if (room <= 0 || out.length >= count) break;
      const [h, min] = t.split(":").map(Number);
      const at = zonedToEpoch(y, m, d, h, min, tz);
      if (at <= now || taken.has(Math.floor(at / 60_000))) continue;
      out.push(at);
      room--;
    }
  }
  return out;
}
