import { IST_OFFSET_MS, istDayStart } from "./time";

/** Wall-clock offset (ms) of `timeZone` from UTC at instant `ms`, DST-aware. */
export function tzOffsetMs(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(ms);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Epoch ms of local wall-clock time y-m-d hh:mm in `timeZone`. */
export function zonedTime(y: number, m: number, d: number, hh: number, mm: number, timeZone: string): number {
  const guess = Date.UTC(y, m, d, hh, mm);
  // Two passes settle the offset across a DST change.
  let t = guess - tzOffsetMs(guess, timeZone);
  t = guess - tzOffsetMs(t, timeZone);
  return t;
}

export interface SessionDef {
  id: string;
  name: string;
  timeZone: string;
  /** Local opening and closing hour (24h) in the session's own time zone. */
  open: [number, number];
  close: [number, number];
}

/** Conventional forex session hours, each in its own city's local time (so DST is handled per city). */
export const SESSIONS: readonly SessionDef[] = [
  { id: "sydney", name: "Sydney", timeZone: "Australia/Sydney", open: [7, 0], close: [16, 0] },
  { id: "tokyo", name: "Tokyo", timeZone: "Asia/Tokyo", open: [9, 0], close: [18, 0] },
  { id: "london", name: "London", timeZone: "Europe/London", open: [8, 0], close: [17, 0] },
  { id: "newyork", name: "New York", timeZone: "America/New_York", open: [8, 0], close: [17, 0] },
];

export interface Window {
  start: number;
  end: number;
}

/** Every occurrence of a session that overlaps [from, to). */
export function sessionWindows(s: SessionDef, from: number, to: number): Window[] {
  const out: Window[] = [];
  // Walk local calendar days from two days before `from` to one after `to`.
  for (let t = from - 2 * 864e5; t < to + 864e5; t += 864e5) {
    const local = new Date(t + tzOffsetMs(t, s.timeZone));
    const [y, m, d] = [local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()];
    const dow = new Date(Date.UTC(y, m, d)).getUTCDay();
    if (dow === 0 || dow === 6) continue; // sessions run Monday to Friday, local time
    const start = zonedTime(y, m, d, s.open[0], s.open[1], s.timeZone);
    const end = zonedTime(y, m, d, s.close[0], s.close[1], s.timeZone);
    if (end > from && start < to && !out.some((w) => w.start === start)) out.push({ start, end });
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * The spot FX week: Sunday 17:00 to Friday 17:00 New York time. Gold, oil and index CFDs follow
 * nearly the same week (with short daily breaks that vary by broker, not modelled here).
 */
export function fxWeek(now: number): { open: boolean; next: number } {
  const ny = "America/New_York";
  const local = new Date(now + tzOffsetMs(now, ny));
  const dow = local.getUTCDay();
  const [y, m, d] = [local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()];
  const fridayClose = zonedTime(y, m, d + (5 - dow), 17, 0, ny);
  const sundayOpen = zonedTime(y, m, d - dow, 17, 0, ny); // this week's Sunday
  if (now >= sundayOpen && now < fridayClose) return { open: true, next: fridayClose };
  const nextOpen = now < sundayOpen ? sundayOpen : zonedTime(y, m, d - dow + 7, 17, 0, ny);
  return { open: false, next: nextOpen };
}

export interface SessionState {
  def: SessionDef;
  /** Windows clipped to the IST day, for drawing. */
  today: Window[];
  open: boolean;
  /** Next open (when closed) or close (when open). */
  next: number | null;
  /** The occurrence to label: the current one if open, else the next. */
  focus: Window | null;
}

export function sessionStates(now: number): { dayStart: number; sessions: SessionState[] } {
  const dayStart = istDayStart(now);
  const dayEnd = dayStart + 864e5;
  const week = fxWeek(now);
  const sessions = SESSIONS.map((def) => {
    const all = sessionWindows(def, now - 864e5, now + 4 * 864e5);
    const current = all.find((w) => now >= w.start && now < w.end);
    const open = Boolean(current) && week.open;
    const upcoming = all.find((w) => w.start > now);
    return {
      def,
      today: sessionWindows(def, dayStart, dayEnd).map((w) => ({
        start: Math.max(w.start, dayStart),
        end: Math.min(w.end, dayEnd),
      })),
      open,
      next: open ? current!.end : (upcoming?.start ?? null),
      focus: (open ? current : upcoming) ?? null,
    };
  });
  return { dayStart, sessions };
}

/** Overlap of two sessions' windows within the IST day (e.g. London–New York). */
export function overlapToday(a: SessionState, b: SessionState): Window | null {
  for (const x of a.today)
    for (const y of b.today) {
      const start = Math.max(x.start, y.start);
      const end = Math.min(x.end, y.end);
      if (end > start) return { start, end };
    }
  return null;
}

export const istMinuteOfDay = (ms: number) => Math.floor(((ms + IST_OFFSET_MS) % 864e5) / 60_000);
