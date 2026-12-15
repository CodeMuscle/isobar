import { atr, ema, rsi } from "./strategies/indicators";
import { swings } from "./strategies/structure";
import { SESSIONS, sessionWindows, type Window } from "./sessions";
import type { Candle } from "./types";

export const last = <T>(a: T[]): T | undefined => a[a.length - 1];
export const lastFinite = (a: number[]) => {
  for (let i = a.length - 1; i >= 0; i--) if (Number.isFinite(a[i])) return a[i];
  return NaN;
};

export function macd(values: number[], fast = 12, slow = 26, signal = 9) {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line = values.map((_, i) => f[i] - s[i]);
  const start = line.findIndex(Number.isFinite);
  const sigPart = start < 0 ? [] : ema(line.slice(start), signal);
  const sig = values.map((_, i) => (i < start || start < 0 ? NaN : sigPart[i - start]));
  return { line, signal: sig, hist: line.map((v, i) => v - sig[i]) };
}

/**
 * Session VWAP from the chart's bars, reset at each New York 17:00 rollover.
 * The CFD feeds send no volume, so every bar weighs the same (a time-weighted average of typical price).
 */
export function sessionVwap(c: Candle[]): number[] {
  const out: number[] = [];
  let sum = 0;
  let n = 0;
  let day = -1;
  for (const k of c) {
    const d = rolloverDay(k.time * 1000);
    if (d !== day) {
      day = d;
      sum = 0;
      n = 0;
    }
    sum += (k.high + k.low + k.close) / 3;
    n++;
    out.push(sum / n);
  }
  return out;
}

/** Trading-day number: days roll over at 17:00 New York. */
export function rolloverDay(ms: number): number {
  const ny = new Date(ms + nyOffset(ms));
  return Math.floor(
    (Date.UTC(ny.getUTCFullYear(), ny.getUTCMonth(), ny.getUTCDate()) + (ny.getUTCHours() >= 17 ? 864e5 : 0)) / 864e5,
  );
}
const nyFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
});
function nyOffset(ms: number) {
  const p = Object.fromEntries(nyFmt.formatToParts(ms).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - Math.floor(ms / 60_000) * 60_000;
}

/** Epoch ms of the most recent 17:00 New York rollover at or before ms. */
export function rolloverStart(ms: number): number {
  let t = Math.floor(ms / 3_600_000) * 3_600_000;
  for (let i = 0; i < 30; i++, t -= 3_600_000) {
    const ny = new Date(t + nyOffset(t));
    if (ny.getUTCHours() === 17 && ny.getUTCMinutes() === 0) return t;
  }
  return t;
}

export interface SrLevel {
  price: number;
  touches: number;
  kind: "resistance" | "support";
}

/** Support and resistance from clustered swing points; a cluster's touches are the swings in it. */
export function srLevels(c: Candle[], price: number, maxEach = 3): SrLevel[] {
  if (c.length < 10) return [];
  const a = lastFinite(atr(c, 14)) || c[c.length - 1].high - c[c.length - 1].low || 1;
  const tol = a * 0.35;
  const pts = swings(c, 2)
    .map((s) => s.price)
    .sort((x, y) => x - y);
  const clusters: { sum: number; n: number }[] = [];
  for (const p of pts) {
    const cl = clusters[clusters.length - 1];
    if (cl && Math.abs(cl.sum / cl.n - p) <= tol) {
      cl.sum += p;
      cl.n++;
    } else clusters.push({ sum: p, n: 1 });
  }
  const lv = clusters.map((k) => ({ price: k.sum / k.n, touches: k.n }));
  const res = lv
    .filter((l) => l.price > price)
    .sort((x, y) => x.price - y.price)
    .slice(0, maxEach)
    .map((l) => ({ ...l, kind: "resistance" as const }));
  const sup = lv
    .filter((l) => l.price <= price)
    .sort((x, y) => y.price - x.price)
    .slice(0, maxEach)
    .map((l) => ({ ...l, kind: "support" as const }));
  return [...res.reverse(), ...sup];
}

/** Classic floor pivots from the previous day's high, low and close. */
export function pivots(h: number, l: number, c: number) {
  const p = (h + l + c) / 3;
  return {
    R3: h + 2 * (p - l),
    R2: p + (h - l),
    R1: 2 * p - l,
    P: p,
    S1: 2 * p - h,
    S2: p - (h - l),
    S3: l - 2 * (h - p),
  };
}

/** Daily bars grouped into weeks (Monday start, by the bar's UTC date). */
export function weeks(daily: Candle[]): Candle[] {
  const out: Candle[] = [];
  for (const d of daily) {
    const dt = new Date((d.time + 12 * 3600) * 1000); // midday, so broker-time daily bars land on the right date
    const dow = (dt.getUTCDay() + 6) % 7;
    const wk = Math.floor(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() - dow) / 1000);
    const lw = out[out.length - 1];
    if (lw && lw.time === wk) {
      lw.high = Math.max(lw.high, d.high);
      lw.low = Math.min(lw.low, d.low);
      lw.close = d.close;
    } else out.push({ time: wk, open: d.open, high: d.high, low: d.low, close: d.close });
  }
  return out;
}

/** High and low of the bars inside a window. */
export function rangeIn(c: Candle[], w: Window) {
  const inside = c.filter((k) => k.time * 1000 >= w.start && k.time * 1000 < w.end);
  if (!inside.length) return null;
  return {
    high: Math.max(...inside.map((k) => k.high)),
    low: Math.min(...inside.map((k) => k.low)),
    bars: inside.length,
  };
}

export type SessionId = "asian" | "london" | "newyork" | "overlap";
export const SESSION_NAMES: Record<SessionId, string> = {
  asian: "Asian session",
  london: "London session",
  newyork: "New York session",
  overlap: "London–New York overlap",
};

/** Windows of a session (Asian = Tokyo hours; overlap = London ∩ New York) between from and to. */
export function windowsOf(id: SessionId, from: number, to: number): Window[] {
  const def = (sid: string) => SESSIONS.find((s) => s.id === sid)!;
  if (id === "overlap") {
    const l = sessionWindows(def("london"), from, to);
    const n = sessionWindows(def("newyork"), from, to);
    const out: Window[] = [];
    for (const a of l)
      for (const b of n) {
        const s = Math.max(a.start, b.start);
        const e = Math.min(a.end, b.end);
        if (e > s) out.push({ start: s, end: e });
      }
    return out;
  }
  return sessionWindows(def(id === "asian" ? "tokyo" : id), from, to);
}

/** Average high-low range per session over the bars given, plus the latest and current session. */
export function sessionStats(hourly: Candle[], id: SessionId, now: number) {
  if (!hourly.length) return null;
  const from = hourly[0].time * 1000;
  const wins = windowsOf(id, from, now + 2 * 864e5).sort((a, b) => a.start - b.start);
  const ranges = wins
    .filter((w) => w.end <= now)
    .map((w) => ({ w, r: rangeIn(hourly, w) }))
    .filter((x): x is { w: Window; r: NonNullable<ReturnType<typeof rangeIn>> } => Boolean(x.r) && x.r!.bars >= 2);
  const current = wins.find((w) => w.start <= now && now < w.end) ?? null;
  const next = wins.find((w) => w.start > now) ?? null;
  const lastDone = ranges[ranges.length - 1] ?? null;
  const recent = ranges.slice(-20);
  const avgRange = recent.length ? recent.reduce((a, x) => a + (x.r.high - x.r.low), 0) / recent.length : null;
  const hoursPer = recent.length ? recent.reduce((a, x) => a + x.r.bars, 0) / recent.length : null;
  return {
    current,
    currentRange: current ? rangeIn(hourly, { start: current.start, end: now + 1 }) : null,
    next,
    last: lastDone,
    avgRange,
    avgHourly: avgRange !== null && hoursPer ? avgRange / hoursPer : null,
    samples: recent.length,
  };
}

/** Average hourly range by IST hour of day (0–23), from hourly bars. */
export function rangeByIstHour(hourly: Candle[]): (number | null)[] {
  const sum = Array<number>(24).fill(0);
  const n = Array<number>(24).fill(0);
  for (const k of hourly) {
    const h = Math.floor(((((k.time + 19_800) % 86400) + 86400) % 86400) / 3600);
    sum[h] += k.high - k.low;
    n[h]++;
  }
  return sum.map((s, i) => (n[i] ? s / n[i] : null));
}

/** Annualised historical volatility (%) from log returns of the last n closes. */
export function hv(closes: number[], n: number, perYear = 252): number | null {
  if (closes.length < n + 1) return null;
  const r: number[] = [];
  for (let i = closes.length - n; i < closes.length; i++) r.push(Math.log(closes[i] / closes[i - 1]));
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  const v = r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1);
  return Math.sqrt(v * perYear) * 100;
}

export function hvSeries(closes: number[], n: number): (number | null)[] {
  return closes.map((_, i) => (i < n ? null : hv(closes.slice(0, i + 1), n)));
}

export const pctChanges = (closes: number[]) => closes.slice(1).map((c, i) => (c - closes[i]) / closes[i]);
export const diffs = (closes: number[]) => closes.slice(1).map((c, i) => c - closes[i]);

export function pearson(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length);
  if (n < 5) return null;
  const x = a.slice(-n);
  const y = b.slice(-n);
  const mx = x.reduce((s, v) => s + v, 0) / n;
  const my = y.reduce((s, v) => s + v, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

/**
 * Lines up two daily series by date (UTC day of the bar's midday) so moves compare like for like.
 * Returns matching closes, oldest first.
 */
export function alignDaily(a: Candle[], b: Candle[]): { t: number[]; a: number[]; b: number[] } {
  const day = (k: Candle) => Math.floor((k.time + 12 * 3600) / 86400);
  const mb = new Map(b.map((k) => [day(k), k.close]));
  const out = { t: [] as number[], a: [] as number[], b: [] as number[] };
  for (const k of a) {
    const v = mb.get(day(k));
    if (v === undefined) continue;
    out.t.push(k.time);
    out.a.push(k.close);
    out.b.push(v);
  }
  return out;
}

export function corrLabel(r: number | null): string {
  if (r === null) return "Not enough data";
  const s = Math.abs(r);
  const kind = r >= 0 ? "positive" : "inverse";
  if (s >= 0.7) return `Strong ${kind}`;
  if (s >= 0.4) return `Moderate ${kind}`;
  if (s >= 0.2) return `Weak ${kind}`;
  return "Little link";
}

export interface Trend {
  score: number;
  label: "Bullish" | "Bearish" | "Neutral";
  ema20: number;
  ema50: number;
  ema200: number;
  rsi: number;
  macdHist: number;
  atr: number;
}

/** Six trend and momentum checks, scored −6…+6. */
export function trendScore(c: Candle[]): Trend | null {
  if (c.length < 60) return null;
  const cl = c.map((k) => k.close);
  const px = cl[cl.length - 1];
  const e20 = lastFinite(ema(cl, 20));
  const e50 = lastFinite(ema(cl, 50));
  const e200 = lastFinite(ema(cl, Math.min(200, cl.length - 1)));
  const r = lastFinite(rsi(cl, 14));
  const m = macd(cl);
  const h = lastFinite(m.hist);
  const a = lastFinite(atr(c, 14));
  const s = [px > e20, px > e50, px > e200, e20 > e50, r > 50, h > 0].reduce((acc, up) => acc + (up ? 1 : -1), 0);
  return {
    score: s,
    label: s >= 2 ? "Bullish" : s <= -2 ? "Bearish" : "Neutral",
    ema20: e20,
    ema50: e50,
    ema200: e200,
    rsi: r,
    macdHist: h,
    atr: a,
  };
}
