/**
 * Calculations behind the Insights pages: what-if rules, time-of-day results, kinds of day,
 * strategy overlap and the daily report. All of them read closed paper trades as they are;
 * nothing here invents a trade or a price.
 */
import { z } from "zod";
import type { ClosedTrade } from "./desk";
import type { Candle } from "./types";
import { IST_OFFSET_MS, istDayStart, istFields } from "./time";

export const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
/** Monday = 0 … Sunday = 6, on the IST calendar. */
export const istWeekdayIndex = (ms: number) => (istFields(ms).getUTCDay() + 6) % 7;
/** Minutes after IST midnight. */
export const istMinutes = (ms: number) => Math.floor(((ms + IST_OFFSET_MS) % 864e5) / 60_000);
export const strategyName = (t: Pick<ClosedTrade, "strategy">) => t.strategy || "Manual";
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export interface Tally {
  trades: number;
  wins: number;
  pnl: number;
}
const tally = (ts: ClosedTrade[]): Tally => ({
  trades: ts.length,
  wins: ts.filter((t) => t.pnl > 0).length,
  pnl: sum(ts.map((t) => t.pnl)),
});

/* ------------------------------------------------------------------ daily report */

export interface DayReport extends Tally {
  day: number;
  trades_: ClosedTrade[];
  byStrategy: (Tally & { strategy: string })[];
  best: ClosedTrade | null;
  worst: ClosedTrade | null;
  /** Running P&L through the day, trade by trade (by close time). */
  path: { time: number; pnl: number }[];
  peak: number;
  low: number;
  firstEntry: number;
  lastExit: number;
}

/** One report per IST day that has a closed trade, newest first. Trades count on the day they closed. */
export function dayReports(trades: ClosedTrade[]): DayReport[] {
  const by = new Map<number, ClosedTrade[]>();
  for (const t of trades) {
    const d = istDayStart(t.closedAt);
    const list = by.get(d) ?? [];
    list.push(t);
    by.set(d, list);
  }
  return [...by.entries()]
    .map(([day, list]) => {
      const ts = [...list].sort((a, b) => a.closedAt - b.closedAt);
      const strategies = [...new Set(ts.map(strategyName))];
      let run = 0;
      const path = ts.map((t) => ({ time: t.closedAt, pnl: (run += t.pnl) }));
      return {
        day,
        ...tally(ts),
        trades_: ts,
        byStrategy: strategies
          .map((s) => ({ strategy: s, ...tally(ts.filter((t) => strategyName(t) === s)) }))
          .sort((a, b) => b.pnl - a.pnl),
        best: ts.reduce<ClosedTrade | null>((b, t) => (!b || t.pnl > b.pnl ? t : b), null),
        worst: ts.reduce<ClosedTrade | null>((b, t) => (!b || t.pnl < b.pnl ? t : b), null),
        path,
        peak: Math.max(0, ...path.map((p) => p.pnl)),
        low: Math.min(0, ...path.map((p) => p.pnl)),
        firstEntry: Math.min(...ts.map((t) => t.openedAt)),
        lastExit: Math.max(...ts.map((t) => t.closedAt)),
      };
    })
    .sort((a, b) => b.day - a.day);
}

/* ------------------------------------------------------------------ what-if rules */

export interface WhatIfRules {
  /** "HH:MM" IST; entries before it are skipped. */
  noEntriesBefore: string | null;
  /** "HH:MM" IST; entries from it on are skipped. */
  noEntriesFrom: string | null;
  /** Monday = 0. */
  skipWeekdays: number[];
  maxTradesPerDay: number | null;
  /** Stop for the day once the booked loss reaches this many dollars. */
  dayLossStop: number | null;
  /** Stop for the day once the booked profit reaches this many dollars. */
  dayProfitStop: number | null;
  /** After this many losses in a row on a day, stop for the day. */
  lossStreakStop: number | null;
  /** Minutes to wait after a losing trade closes before the next entry. */
  coolDownMin: number | null;
  /** Strategies left out entirely. */
  skipStrategies: string[];
}
export const NO_RULES: WhatIfRules = {
  noEntriesBefore: null,
  noEntriesFrom: null,
  skipWeekdays: [],
  maxTradesPerDay: null,
  dayLossStop: null,
  dayProfitStop: null,
  lossStreakStop: null,
  coolDownMin: null,
  skipStrategies: [],
};
const hhmm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + (m || 0);
};

export interface WhatIfResult {
  kept: ClosedTrade[];
  skipped: { trade: ClosedTrade; reason: string }[];
}

/**
 * Replays the trades in entry order and drops those the rules would have prevented. It can only
 * remove trades: the trades that were never taken can't be added back, so a rule that would have
 * freed room for a different trade isn't credited with it.
 */
export function applyWhatIf(trades: ClosedTrade[], r: WhatIfRules): WhatIfResult {
  const kept: ClosedTrade[] = [];
  const skipped: WhatIfResult["skipped"] = [];
  const day = new Map<number, { n: number; booked: ClosedTrade[]; stopped: string | null }>();
  for (const t of [...trades].sort((a, b) => a.openedAt - b.openedAt)) {
    const d = istDayStart(t.openedAt);
    const st = day.get(d) ?? { n: 0, booked: [], stopped: null };
    day.set(d, st);
    // Only trades kept and already closed by this entry count toward the day's limits.
    const closedBefore = st.booked.filter((k) => k.closedAt <= t.openedAt);
    const booked = sum(closedBefore.map((k) => k.pnl));
    let streak = 0;
    for (const k of [...closedBefore].sort((a, b) => b.closedAt - a.closedAt)) {
      if (k.pnl < 0) streak++;
      else break;
    }
    const lastLoss = closedBefore.filter((k) => k.pnl < 0).sort((a, b) => b.closedAt - a.closedAt)[0];
    const min = istMinutes(t.openedAt);
    let reason: string | null = null;
    if (r.skipStrategies.includes(strategyName(t))) reason = "Strategy left out";
    else if (r.skipWeekdays.includes(istWeekdayIndex(t.openedAt)))
      reason = `${WEEKDAY_NAMES[istWeekdayIndex(t.openedAt)]} skipped`;
    else if (r.noEntriesBefore && min < hhmm(r.noEntriesBefore)) reason = `Before ${r.noEntriesBefore}`;
    else if (r.noEntriesFrom && min >= hhmm(r.noEntriesFrom)) reason = `From ${r.noEntriesFrom} on`;
    else if (r.dayLossStop !== null && booked <= -Math.abs(r.dayLossStop)) reason = "Day loss stop reached";
    else if (r.dayProfitStop !== null && booked >= Math.abs(r.dayProfitStop)) reason = "Day profit target reached";
    else if (r.lossStreakStop !== null && streak >= r.lossStreakStop) reason = `${streak} losses in a row`;
    else if (r.maxTradesPerDay !== null && st.n >= r.maxTradesPerDay) reason = `Over ${r.maxTradesPerDay} a day`;
    else if (r.coolDownMin !== null && lastLoss && t.openedAt - lastLoss.closedAt < r.coolDownMin * 60_000)
      reason = `Within ${r.coolDownMin} min of a loss`;
    if (reason) {
      skipped.push({ trade: t, reason });
      continue;
    }
    st.n++;
    st.booked.push(t);
    kept.push(t);
  }
  return { kept, skipped };
}

export interface CurvePoint {
  day: number;
  pnl: number;
}
/** Cumulative P&L at the end of each day in `days` (IST midnights, ascending). */
export function dailyCurve(trades: ClosedTrade[], days: number[]): CurvePoint[] {
  const per = new Map<number, number>();
  for (const t of trades) per.set(istDayStart(t.closedAt), (per.get(istDayStart(t.closedAt)) ?? 0) + t.pnl);
  let run = 0;
  return days.map((d) => ({ day: d, pnl: (run += per.get(d) ?? 0) }));
}
export const tradeDays = (trades: ClosedTrade[]) =>
  [...new Set(trades.map((t) => istDayStart(t.closedAt)))].sort((a, b) => a - b);

export interface Summary extends Tally {
  worstDay: number;
  deepestDip: number;
  greenDays: number;
  days: number;
}
export function summary(trades: ClosedTrade[]): Summary {
  const days = tradeDays(trades);
  const curve = dailyCurve(trades, days);
  let peak = 0;
  let dip = 0;
  for (const p of curve) {
    peak = Math.max(peak, p.pnl);
    dip = Math.max(dip, peak - p.pnl);
  }
  const perDay = days.map((d, i) => curve[i].pnl - (i ? curve[i - 1].pnl : 0));
  return {
    ...tally(trades),
    worstDay: Math.min(0, ...perDay),
    deepestDip: dip,
    greenDays: perDay.filter((p) => p > 0).length,
    days: days.length,
  };
}

/* ------------------------------------------------------------------ time of day */

/** Results by IST weekday (entry day). */
export const byWeekday = (trades: ClosedTrade[]) =>
  WEEKDAY_NAMES.map((name, i) => ({ name, ...tally(trades.filter((t) => istWeekdayIndex(t.openedAt) === i)) }));

/** Results by IST entry hour, 0–23. */
export const byHour = (trades: ClosedTrade[]) =>
  Array.from({ length: 24 }, (_, h) => ({
    hour: h,
    ...tally(trades.filter((t) => Math.floor(istMinutes(t.openedAt) / 60) === h)),
  }));

/** Weekday × entry hour, with an "every day" row. Cells with no trades are null. */
export function weekdayHourGrid(trades: ClosedTrade[]) {
  const cell = (ts: ClosedTrade[]) => (ts.length ? tally(ts) : null);
  const rows: { name: string; cells: (Tally | null)[] }[] = WEEKDAY_NAMES.slice(0, 5).map((name, w) => ({
    name,
    cells: Array.from({ length: 24 }, (_, h) =>
      cell(trades.filter((t) => istWeekdayIndex(t.openedAt) === w && Math.floor(istMinutes(t.openedAt) / 60) === h)),
    ),
  }));
  rows.push({
    name: "Every day",
    cells: Array.from({ length: 24 }, (_, h) =>
      cell(trades.filter((t) => Math.floor(istMinutes(t.openedAt) / 60) === h)),
    ),
  });
  return rows;
}

/** For each hour h: the total of trades entered before h IST, i.e. what you'd have made with no entries from h on. */
export const stopEnteringAt = (trades: ClosedTrade[]) =>
  Array.from({ length: 25 }, (_, h) => ({
    hour: h,
    pnl: sum(trades.filter((t) => istMinutes(t.openedAt) < h * 60).map((t) => t.pnl)),
  }));

/** Trades grouped into equal-width P&L bands. */
export function outcomeBands(trades: ClosedTrade[], bands = 8) {
  if (!trades.length) return [];
  const lo = Math.min(...trades.map((t) => t.pnl));
  const hi = Math.max(...trades.map((t) => t.pnl));
  const w = (hi - lo) / bands || 1;
  return Array.from({ length: bands }, (_, i) => {
    const from = lo + i * w;
    const to = i === bands - 1 ? hi : from + w;
    const ts = trades.filter((t) => (i === bands - 1 ? t.pnl >= from && t.pnl <= to : t.pnl >= from && t.pnl < to));
    return { from, to, count: ts.length, pnl: sum(ts.map((t) => t.pnl)) };
  });
}

/* ------------------------------------------------------------------ kinds of day */

export type DayKind = "trend-up" | "trend-down" | "sideways" | "wild" | "drift";
export type Gap = "gap-up" | "flat" | "gap-down";
export const KIND_LABEL: Record<DayKind, string> = {
  "trend-up": "Trend up",
  "trend-down": "Trend down",
  sideways: "Sideways",
  wild: "Wild",
  drift: "Mild drift",
};
export const GAP_LABEL: Record<Gap, string> = { "gap-up": "Gap up", flat: "Flat open", "gap-down": "Gap down" };

export interface DayType {
  /** IST midnight of the candle's day. */
  day: number;
  kind: DayKind;
  gap: Gap;
  /** Close vs previous close, %. */
  move: number;
  /** Range against the previous 20 days' average range. */
  rangeX: number;
  /** Where the close sits in the day's range, 0 (low) to 1 (high). */
  closedAt: number;
  candle: Candle;
}

/**
 * Labels each daily gold candle from its own shape, using only that day and the 20 before it:
 * - wild: range at least 1.6× the average;
 * - trend up / down: body at least 55% of the range and a move of at least 0.6 of the average range;
 * - sideways: range at most 0.75× the average, or a small body;
 * - mild drift: everything else.
 * A gap is an open more than 0.15 of the average range away from the previous close.
 */
export function classifyDays(daily: Candle[]): DayType[] {
  const out: DayType[] = [];
  for (let i = 1; i < daily.length; i++) {
    const c = daily[i];
    const prev = daily[i - 1];
    const back = daily.slice(Math.max(0, i - 20), i);
    const avg = sum(back.map((k) => k.high - k.low)) / back.length;
    if (!(avg > 0) || back.length < 5) continue;
    const range = c.high - c.low;
    const body = Math.abs(c.close - c.open);
    const net = c.close - prev.close;
    const rangeX = range / avg;
    let kind: DayKind;
    if (rangeX >= 1.6) kind = "wild";
    else if (range > 0 && body / range >= 0.55 && Math.abs(net) >= 0.6 * avg)
      kind = net > 0 ? "trend-up" : "trend-down";
    else if (rangeX <= 0.75 || (range > 0 && body / range < 0.25)) kind = "sideways";
    else kind = "drift";
    const g = c.open - prev.close;
    out.push({
      day: istDayStart(c.time * 1000),
      kind,
      gap: g > 0.15 * avg ? "gap-up" : g < -0.15 * avg ? "gap-down" : "flat",
      move: (net / prev.close) * 100,
      rangeX,
      closedAt: range > 0 ? (c.close - c.low) / range : 0.5,
      candle: c,
    });
  }
  return out;
}

/** Pearson correlation; null when either side doesn't vary or there are fewer than 3 pairs. */
export function correlation(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const mx = sum(xs.slice(0, n)) / n;
  const my = sum(ys.slice(0, n)) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

/* ------------------------------------------------------------------ strategy overlap */

/** Daily P&L per strategy over the days any of them traded. */
export function dailyByStrategy(trades: ClosedTrade[]) {
  const days = tradeDays(trades);
  const names = [...new Set(trades.map(strategyName))].sort();
  const idx = new Map(days.map((d, i) => [d, i]));
  const rows = names.map((name) => {
    const v = days.map(() => 0);
    const traded = days.map(() => false);
    for (const t of trades)
      if (strategyName(t) === name) {
        const i = idx.get(istDayStart(t.closedAt))!;
        v[i] += t.pnl;
        traded[i] = true;
      }
    return { name, values: v, traded };
  });
  return { days, names, rows };
}

export interface Team {
  members: string[];
  net: number;
  /** Largest fall from a running high, in dollars. */
  worstFall: number;
}
/** Every combination of strategies (up to 8), with its net and worst fall. */
export function teams(trades: ClosedTrade[]): Team[] {
  const { days, names, rows } = dailyByStrategy(trades);
  if (names.length > 8) return [];
  const out: Team[] = [];
  for (let mask = 1; mask < 1 << names.length; mask++) {
    const members = names.filter((_, i) => mask & (1 << i));
    let run = 0;
    let peak = 0;
    let fall = 0;
    for (let d = 0; d < days.length; d++) {
      run += sum(rows.filter((_, i) => mask & (1 << i)).map((r) => r.values[d]));
      peak = Math.max(peak, run);
      fall = Math.max(fall, peak - run);
    }
    out.push({ members, net: run, worstFall: fall });
  }
  return out;
}

/** Days on which two or more strategies traded and every one of them lost. */
export function allRedDays(trades: ClosedTrade[]) {
  const { days, rows } = dailyByStrategy(trades);
  let multi = 0;
  let red = 0;
  for (let d = 0; d < days.length; d++) {
    const traded = rows.filter((r) => r.traded[d]);
    if (traded.length < 2) continue;
    multi++;
    if (traded.every((r) => r.values[d] < 0)) red++;
  }
  return { multi, red };
}

/* ------------------------------------------------------------------ strategy edge */

export interface Edge extends Tally {
  strategy: string;
  perTrade: number;
  profitFactor: number | null;
  /** Net without the single best trade. */
  withoutBest: number;
  best: ClosedTrade | null;
  /** Average of the last 10 trades vs the ones before, when there are 20+. */
  recent: { last: number; before: number } | null;
  worstFall: number;
}
export function edges(trades: ClosedTrade[]): Edge[] {
  const names = [...new Set(trades.map(strategyName))];
  return names
    .map((strategy) => {
      const ts = trades.filter((t) => strategyName(t) === strategy).sort((a, b) => a.closedAt - b.closedAt);
      const tt = tally(ts);
      const gains = sum(ts.filter((t) => t.pnl > 0).map((t) => t.pnl));
      const losses = -sum(ts.filter((t) => t.pnl < 0).map((t) => t.pnl));
      const best = ts.reduce<ClosedTrade | null>((b, t) => (!b || t.pnl > b.pnl ? t : b), null);
      let run = 0;
      let peak = 0;
      let fall = 0;
      for (const t of ts) {
        run += t.pnl;
        peak = Math.max(peak, run);
        fall = Math.max(fall, peak - run);
      }
      const avg = (xs: ClosedTrade[]) => (xs.length ? sum(xs.map((t) => t.pnl)) / xs.length : 0);
      return {
        strategy,
        ...tt,
        perTrade: ts.length ? tt.pnl / ts.length : 0,
        profitFactor: losses > 0 ? gains / losses : null,
        withoutBest: tt.pnl - (best?.pnl ?? 0),
        best,
        recent: ts.length >= 20 ? { last: avg(ts.slice(-10)), before: avg(ts.slice(0, -10)) } : null,
        worstFall: fall,
      };
    })
    .sort((a, b) => b.pnl - a.pnl);
}

/* ------------------------------------------------------------------ signal log and schedules (shared with the server runner) */

export const SIGNAL_OUTCOMES = ["opened", "skipped", "blocked", "refused", "missed"] as const;
export type SignalOutcome = (typeof SIGNAL_OUTCOMES)[number];
export const signalSchema = z.object({
  id: z.string(),
  time: z.number(),
  strategy: z.string(),
  side: z.enum(["buy", "sell"]),
  outcome: z.enum(SIGNAL_OUTCOMES),
  note: z.string(),
  /** The paper position it opened, to follow it to its close. */
  position: z.string().optional(),
});
export type SignalEvent = z.infer<typeof signalSchema>;

export const scheduleSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Monday = 0 … Sunday = 6 (IST). */
  days: z.array(z.number().int().min(0).max(6)),
  /** "HH:MM" IST; `to` before `from` runs past midnight. */
  from: z.string(),
  to: z.string(),
  strategies: z.array(z.string()),
  on: z.boolean(),
});
export type Schedule = z.infer<typeof scheduleSchema>;
export const schedulesSchema = z.object({ enabled: z.boolean(), items: z.array(scheduleSchema) });
export type Schedules = z.infer<typeof schedulesSchema>;

/** Whether a schedule is running at `now`. */
export function scheduleActive(s: Schedule, now: number) {
  if (!s.on) return false;
  const d = istFields(now);
  const wd = (d.getUTCDay() + 6) % 7;
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  const from = hhmm(s.from);
  const to = hhmm(s.to);
  if (from <= to) return s.days.includes(wd) && m >= from && m < to;
  // Past midnight: the part after midnight belongs to the previous day's schedule.
  return (s.days.includes(wd) && m >= from) || (s.days.includes((wd + 6) % 7) && m < to);
}
/** Null when `strategy` may trade now under these schedules; otherwise why not. */
export function scheduleBlockFor(s: Schedules, strategy: string, now: number): string | null {
  if (!s.enabled || !s.items.some((x) => x.on)) return null;
  const live = s.items.filter((x) => scheduleActive(x, now));
  if (!live.length) return "No schedule is running now";
  return live.some((x) => x.strategies.includes(strategy)) ? null : "Not in the schedule running now";
}
