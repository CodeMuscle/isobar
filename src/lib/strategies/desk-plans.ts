import { z } from "zod";
import { fold } from "../candles";
import type { CalendarEvent, Candle } from "../types";
import { hm, nyClock, nyTime } from "./clock";
import { atr, ema } from "./indicators";
import { swings } from "./structure";
import type { Direction, Setup } from "./types";

/**
 * The desk plans: written-down trading plans with their own timeframes, exits and risk.
 * Unlike the scanner's setups they manage the trade after entry (half off at 2R, a trailing stop,
 * a New York close exit), size it by risk, and keep out of the biggest US releases.
 */
export const TREND_PULLBACK = "Trend pullback";
export const LONDON_RANGE = "London range breakout";
export const DAILY_BREAKOUT = "Daily breakout swing";
export const TURTLE = "Turtle 55/20 breakout";
export const DESK_PLAN_NAMES = [TREND_PULLBACK, LONDON_RANGE, DAILY_BREAKOUT, TURTLE] as const;
export type DeskPlanName = (typeof DESK_PLAN_NAMES)[number];
export const isDeskPlan = (name: string | undefined): name is DeskPlanName =>
  (DESK_PLAN_NAMES as readonly string[]).includes(name ?? "");

/**
 * Plans that only backtest, until imported history shows whether they work: the runner never trades them.
 * Their rules are textbook ones, not yet tested on gold over a long enough period.
 */
export const NY_OPEN_RANGE = "NY opening range breakout";
export const NR7 = "NR7 breakout";
export const BACKTEST_PLAN_NAMES = [NY_OPEN_RANGE, NR7] as const;
export type PlanName = DeskPlanName | (typeof BACKTEST_PLAN_NAMES)[number];
export const isPlanName = (name: string | undefined): name is PlanName =>
  isDeskPlan(name) || (BACKTEST_PLAN_NAMES as readonly string[]).includes(name ?? "");

/** The timeframe each plan enters on. */
export const PLAN_TF: Record<PlanName, "15m" | "1h" | "1d"> = {
  [TREND_PULLBACK]: "1h",
  [LONDON_RANGE]: "15m",
  [DAILY_BREAKOUT]: "1d",
  [TURTLE]: "1d",
  [NY_OPEN_RANGE]: "15m",
  [NR7]: "1h",
};

/** One line each, shown under the name in lists. */
export const DESK_PLAN_TEXT: Record<PlanName, string> = {
  [TREND_PULLBACK]: "4H 50/200 EMA trend, 1H pullback to the 20 or 50 EMA · Half at 2R, trail the rest",
  [LONDON_RANGE]: "Asian range 5:30 AM–12:30 PM IST, first 15M close outside after 1:30 PM · Out by the NY close",
  [DAILY_BREAKOUT]:
    "Daily close beyond the 20-day high or low · 2× ATR stop, trailed · Half size while the Turtle holds the move",
  [TURTLE]:
    "Daily close beyond the 55-day high or low · 2× ATR(20) stop, out at the 20-day low or high · Half size while Daily breakout swing holds the move",
  [NY_OPEN_RANGE]:
    "Range of 9:30–10:00 AM New York, first 15M close outside it by noon · 2R target, out by the NY close",
  [NR7]: "Day after the narrowest range of 7 days, first 1H close outside it · 2R target, out by the NY close",
};

/** The rules shared by all three plans. Every one is shown on the Strategy report and can be changed there. */
export const planRulesSchema = z.object({
  /** Account risk per trade, in percent. */
  riskPct: z.number().min(0.1).max(2).default(0.5),
  /** Losses in one IST day after which a plan stops for the day. */
  lossesPerDay: z.number().int().min(1).max(5).default(2),
  /** Minutes either side of US CPI, NFP and FOMC with no new entries. */
  newsMinutes: z.number().int().min(0).max(240).default(30),
  /** London range breakout target, as a multiple of the Asian range. */
  londonTarget: z.number().min(0.5).max(3).default(1.5),
  /** Skip a London day whose Asian range is wider than this share of the 14-day ATR. */
  wideRange: z.number().min(0.2).max(2).default(0.6),
});
export type PlanRules = z.infer<typeof planRulesSchema>;
export const DEFAULT_PLAN_RULES: PlanRules = planRulesSchema.parse({});

/** How an open trade is managed after entry. Stored on the position. */
export const manageSchema = z.object({
  /** One R: the entry-to-stop distance at entry, in price. */
  r: z.number().positive(),
  /** Price at which half the position closes, or null for none. */
  partialAt: z.number().nullable(),
  partialDone: z.boolean().default(false),
  /** Trailing distance in price, or null for a fixed stop. */
  trail: z.number().positive().nullable(),
  /** Trail from entry (the daily swing) rather than only after the partial (the trend pullback). */
  trailFromStart: z.boolean().default(false),
  /** Best price reached since entry. */
  best: z.number(),
  /** Close the trade at this time (epoch ms), or null. */
  exitBy: z.number().nullable(),
  /** Profit already taken by the partial close, in dollars. */
  banked: z.number().default(0),
  /** Lots at entry, before any partial close. */
  lots0: z.number().positive(),
  /** Last 5M bar (epoch seconds) the server has applied, so a bar is never counted twice. */
  through: z.number().default(0),
  /** Days of the exit channel (the Turtle's 20-day low or high): the stop moves up to it each day. */
  channel: z.number().int().positive().nullable().default(null),
});
export type Manage = z.infer<typeof manageSchema>;

/** What a plan's setup asks of the trade it opens; the runner turns it into a Manage once it has a fill. */
export interface PlanSpec {
  partialR: number | null;
  trailR: number | null;
  trailFromStart: boolean;
  exitBy: number | null;
  /** Days of an exit channel the stop follows, or none. */
  channel?: number | null;
}

export type PlanSetup = Setup & { strategy: PlanName; tf: "15m" | "1h" | "1d"; spec: PlanSpec };

const H4 = 14_400;
const DAY = 86_400;
const round = (v: number) => Math.round(v * 100) / 100;
const fmt = (v: number) => v.toFixed(2);

function make(
  strategy: PlanName,
  family: Setup["family"],
  direction: Direction,
  time: number,
  entry: number,
  stop: number,
  target: number | null,
  spec: PlanSpec,
  reason: string,
  confirmations: string[],
): PlanSetup {
  const risk = Math.abs(entry - stop);
  return {
    id: `${strategy}:${direction}:${time}`,
    strategy,
    family,
    direction,
    status: "active",
    time,
    entry: round(entry),
    stop: round(stop),
    target: target === null ? null : round(target),
    rr: target === null || !risk ? null : Math.round((Math.abs(target - entry) / risk) * 10) / 10,
    reason,
    confirmations,
    tf: PLAN_TF[strategy],
    spec,
  };
}

/** Bars that have closed by `nowSec`. */
const closedBars = (c: Candle[], sec: number, nowSec: number) => c.filter((k) => k.time + sec <= nowSec);

// ---------- Trend pullback ----------

export const TREND_EMA_BARS = 200;

/**
 * 4H for direction, 1H for the entry. Long only while the last closed 4H bar is above its 200 EMA and the
 * 50 EMA is above the 200 (short in reverse). Entry on a closed 1H candle that dipped to the 20 or 50 EMA
 * and closed back the trend's way. Stop beyond the last 1H swing, or 1.5× ATR(14) when there is no swing
 * within 3 ATR. Half comes off at 2R; the rest trails 1.5 ATR behind the best price, never below entry.
 */
export function trendPullback(
  h1All: Candle[],
  h4All: Candle[],
  nowSec: number,
  scan = 48,
): { setups: PlanSetup[]; waiting: string | null } {
  const h4 = closedBars(h4All, H4, nowSec);
  const h1 = closedBars(h1All, 3600, nowSec);
  if (h4.length < TREND_EMA_BARS + 1)
    return { setups: [], waiting: `Collecting 4H history for the 200 EMA: ${h4.length} of ${TREND_EMA_BARS + 1} bars` };
  if (h1.length < 60) return { setups: [], waiting: `Waiting for 1H bars: ${h1.length} of 60` };
  const c4 = h4.map((k) => k.close);
  const e50 = ema(c4, 50);
  const e200 = ema(c4, TREND_EMA_BARS);
  const c1 = h1.map((k) => k.close);
  const e20h = ema(c1, 20);
  const e50h = ema(c1, 50);
  const a = atr(h1, 14);
  const sw = swings(h1, 2);
  const out: PlanSetup[] = [];
  let j = -1;
  for (let k = Math.max(50, h1.length - scan); k < h1.length; k++) {
    const bar = h1[k];
    const closeAt = bar.time + 3600;
    while (j + 1 < h4.length && h4[j + 1].time + H4 <= closeAt) j++;
    if (j < TREND_EMA_BARS - 1 || !Number.isFinite(e200[j]) || !Number.isFinite(a[k])) continue;
    const up = h4[j].close > e200[j] && e50[j] > e200[j];
    const down = h4[j].close < e200[j] && e50[j] < e200[j];
    if (!up && !down) continue;
    const dir: Direction = up ? "long" : "short";
    const s = up ? 1 : -1;
    // The pullback: the bar reached the 20 EMA (or deeper, the 50) and closed back beyond the one it touched.
    const touched50 = up ? bar.low <= e50h[k] : bar.high >= e50h[k];
    const touched20 = up ? bar.low <= e20h[k] : bar.high >= e20h[k];
    if (!touched20 && !touched50) continue;
    const line = touched50 ? e50h[k] : e20h[k];
    const turned = up ? bar.close > bar.open && bar.close > line : bar.close < bar.open && bar.close < line;
    if (!turned) continue;
    const entry = bar.close;
    const atrK = a[k];
    // The last swing on the stop side, confirmed by this bar (two bars each side).
    let swing: (typeof sw)[number] | undefined;
    for (let q = sw.length - 1; q >= 0 && !swing; q--) {
      const x = sw[q];
      if (k - x.i > 30) break;
      if (x.i + 2 <= k && x.kind === (up ? "low" : "high") && (up ? x.price < entry : x.price > entry)) swing = x;
    }
    const buffer = 0.1 * atrK;
    const swingStop = swing ? swing.price - s * buffer : null;
    const useSwing = swingStop !== null && Math.abs(entry - swingStop) <= 3 * atrK;
    const stop = useSwing ? swingStop : entry - s * 1.5 * atrK;
    const r = Math.abs(entry - stop);
    if (!(r > 0)) continue;
    out.push(
      make(
        TREND_PULLBACK,
        "Trend",
        dir,
        bar.time,
        entry,
        stop,
        entry + s * 2 * r,
        { partialR: 2, trailR: (1.5 * atrK) / r, trailFromStart: false, exitBy: null },
        `4H ${up ? "above" : "below"} its 200 EMA with the 50 ${up ? "above" : "below"} it; 1H pulled back to the ${touched50 ? "50" : "20"} EMA (${fmt(line)}) and closed back ${up ? "up" : "down"}.`,
        [
          `4H trend ${up ? "up" : "down"}: 50 EMA ${fmt(e50[j])}, 200 EMA ${fmt(e200[j])}`,
          `Pullback to the 1H ${touched50 ? "50" : "20"} EMA`,
          useSwing ? `Stop beyond the last 1H swing at ${fmt(swing!.price)}` : `Stop 1.5× ATR(14) = ${fmt(1.5 * atrK)}`,
          "Half off at 2R, then trail 1.5 ATR",
        ],
      ),
    );
  }
  return { setups: out, waiting: null };
}

// ---------- London range breakout ----------

/** IST 05:30 is 00:00 UTC; the Asian range runs to 12:30 IST (07:00 UTC); London opens 13:30 IST (08:00 UTC). */
const ASIA_FROM = 0;
const ASIA_TO = 7 * 3600;
const LONDON_OPEN = 8 * 3600;

/** New York's 5 PM close on the New York day that contains `sec`, epoch seconds. */
export const nyCloseAfter = (sec: number) => {
  const ny = nyClock(sec);
  const close = nyTime(ny.day, hm(17));
  return close > sec ? close : nyTime(ny.day + 1, hm(17));
};

/** Daily ATR(14) known before the UTC day starting at `dayStart`, from daily bars. */
function atrBefore(d1: Candle[], atrs: number[], dayStart: number): number | null {
  let i = -1;
  for (let k = 0; k < d1.length; k++) if (d1[k].time + DAY <= dayStart) i = k;
  return i >= 0 && Number.isFinite(atrs[i]) ? atrs[i] : null;
}

/**
 * 15M chart. The Asian range is 5:30 AM–12:30 PM IST. The first 15M close outside it after London opens at
 * 1:30 PM IST is the entry; the stop sits at the other side of the range, the target is `londonTarget` × the
 * range, and the trade closes at the New York close. A day whose range is wider than `wideRange` × the 14-day
 * ATR is skipped, and shown as skipped.
 */
export function londonRange(
  m15All: Candle[],
  d1: Candle[],
  nowSec: number,
  rules: Pick<PlanRules, "londonTarget" | "wideRange">,
  days = 3,
): PlanSetup[] {
  const m15 = closedBars(m15All, 900, nowSec);
  if (!m15.length) return [];
  const atrs = atr(d1, 14);
  const out: PlanSetup[] = [];
  const lastDay = Math.floor(m15[m15.length - 1].time / DAY) * DAY;
  for (let day = lastDay - (days - 1) * DAY; day <= lastDay; day += DAY) {
    const asia = m15.filter((k) => k.time >= day + ASIA_FROM && k.time < day + ASIA_TO);
    // A range needs most of its 28 bars; a holiday or a gap in the feed leaves it unmarked.
    if (asia.length < 24) continue;
    const hi = Math.max(...asia.map((k) => k.high));
    const lo = Math.min(...asia.map((k) => k.low));
    const range = hi - lo;
    if (!(range > 0)) continue;
    const exitBy = nyCloseAfter(day + LONDON_OPEN);
    const after = m15.filter((k) => k.time >= day + LONDON_OPEN && k.time + 900 <= exitBy);
    const brk = after.find((k) => k.close > hi || k.close < lo);
    if (!brk) continue;
    const up = brk.close > hi;
    const dir: Direction = up ? "long" : "short";
    const dAtr = atrBefore(d1, atrs, day);
    const rangeText = `Asian range ${fmt(lo)}–${fmt(hi)} (${fmt(range)})`;
    if (dAtr !== null && range > rules.wideRange * dAtr) {
      out.push({
        ...make(LONDON_RANGE, "Breakout", dir, brk.time, brk.close, up ? lo : hi, null, emptySpec, "", []),
        status: "watch",
        target: null,
        rr: null,
        reason: `Skipped: the ${rangeText.charAt(0).toLowerCase() + rangeText.slice(1)} is ${Math.round((range / dAtr) * 100)}% of the 14-day ATR (${fmt(dAtr)}), above the ${Math.round(rules.wideRange * 100)}% limit.`,
        confirmations: ["Range too wide"],
      });
      continue;
    }
    const entry = brk.close;
    const stop = up ? lo : hi;
    out.push(
      make(
        LONDON_RANGE,
        "Breakout",
        dir,
        brk.time,
        entry,
        stop,
        entry + (up ? 1 : -1) * rules.londonTarget * range,
        { partialR: null, trailR: null, trailFromStart: false, exitBy: exitBy * 1000 },
        `First 15M close ${up ? "above" : "below"} the ${rangeText} after London opened.`,
        [
          rangeText,
          dAtr === null
            ? "14-day ATR not known: width not checked"
            : `Range ${Math.round((range / dAtr) * 100)}% of the 14-day ATR`,
          `Target ${rules.londonTarget}× the range`,
          "Closes by the New York close",
        ],
      ),
    );
  }
  return out;
}

const emptySpec: PlanSpec = { partialR: null, trailR: null, trailFromStart: false, exitBy: null };

// ---------- Daily breakout swing ----------

/**
 * Daily chart. A daily close above the prior 20 days' high buys; one below their low sells. The stop starts
 * 2× ATR(14) away and trails the best price by the same distance. No fixed target: it holds for days or weeks.
 */
/**
 * Other settings for the two daily breakout plans, for stress tests only: the live plans always use the defaults.
 * entryDays: the breakout lookback; stopAtr: the starting stop in ATRs; exitDays: the Turtle's exit channel.
 */
export interface BreakoutVariant {
  entryDays?: number;
  stopAtr?: number;
  exitDays?: number;
}

export function dailyBreakout(d1All: Candle[], nowSec: number, scan = 5, v: BreakoutVariant = {}): PlanSetup[] {
  const days = v.entryDays ?? 20;
  const mult = v.stopAtr ?? 2;
  const d1 = closedBars(d1All, DAY, nowSec);
  if (d1.length < days + 2) return [];
  const a = atr(d1, 14);
  const out: PlanSetup[] = [];
  for (let k = Math.max(days, d1.length - scan); k < d1.length; k++) {
    const win = d1.slice(k - days, k);
    const hi = Math.max(...win.map((x) => x.high));
    const lo = Math.min(...win.map((x) => x.low));
    const bar = d1[k];
    if (!Number.isFinite(a[k])) continue;
    const up = bar.close > hi;
    if (!up && !(bar.close < lo)) continue;
    const s = up ? 1 : -1;
    const dist = mult * a[k];
    out.push(
      make(
        DAILY_BREAKOUT,
        "Breakout",
        up ? "long" : "short",
        bar.time,
        bar.close,
        bar.close - s * dist,
        null,
        { partialR: null, trailR: 1, trailFromStart: true, exitBy: null },
        `Daily close ${up ? "above the 20-day high" : "below the 20-day low"} (${fmt(up ? hi : lo)}).`,
        [
          `20-day ${up ? "high" : "low"} ${fmt(up ? hi : lo)}`,
          `Stop 2× ATR(14) = ${fmt(dist)}, trailed`,
          "No fixed target",
        ],
      ),
    );
  }
  return out;
}

// ---------- backtest-only: NY opening range ----------

/**
 * Backtest only. 15M chart. The opening range is the two bars from 9:30 to 10:00 AM New York (the US stock
 * open, gold's busiest hour). The first 15M close outside it between 10:00 AM and noon is the entry; the stop
 * is the other side of the range, the target 2R, and anything open closes at the New York close (5 PM).
 */
export function nyOpenRange(m15All: Candle[], nowSec: number): PlanSetup[] {
  const m15 = closedBars(m15All, 900, nowSec);
  const byDay = new Map<number, Candle[]>();
  for (const k of m15) {
    const d = nyClock(k.time).day;
    const list = byDay.get(d);
    if (list) list.push(k);
    else byDay.set(d, [k]);
  }
  const out: PlanSetup[] = [];
  for (const [day, bars] of byDay) {
    const from = nyTime(day, hm(9, 30));
    const range = bars.filter((k) => k.time >= from && k.time < from + 1800);
    if (range.length < 2) continue;
    const hi = Math.max(...range.map((k) => k.high));
    const lo = Math.min(...range.map((k) => k.low));
    if (!(hi > lo)) continue;
    const noon = nyTime(day, hm(12));
    const brk = bars.find((k) => k.time >= from + 1800 && k.time + 900 <= noon && (k.close > hi || k.close < lo));
    if (!brk) continue;
    const up = brk.close > hi;
    const stop = up ? lo : hi;
    out.push(
      make(
        NY_OPEN_RANGE,
        "Breakout",
        up ? "long" : "short",
        brk.time,
        brk.close,
        stop,
        brk.close + 2 * (brk.close - stop),
        { partialR: null, trailR: null, trailFromStart: false, exitBy: nyTime(day, hm(17)) * 1000 },
        `First 15M close ${up ? "above" : "below"} the 9:30–10:00 AM New York range (${fmt(lo)}–${fmt(hi)}).`,
        [`Opening range ${fmt(lo)}–${fmt(hi)}`, "Target 2R", "Closes by the New York close"],
      ),
    );
  }
  return out.sort((a, b) => a.time - b.time);
}

// ---------- backtest-only: NR7 ----------

/**
 * Backtest only. A day whose high-to-low range is the narrowest of the last seven (Crabel's NR7) marks a coil.
 * On the next UTC day, the first 1H close outside that day's range is the entry; the stop is the other side,
 * the target 2R, and anything open closes at the New York close.
 */
export function nr7(h1All: Candle[], nowSec: number): PlanSetup[] {
  const h1 = closedBars(h1All, 3600, nowSec);
  const last = h1.at(-1)?.time ?? 0;
  const d1 = fold(h1, DAY).filter((d) => d.time + DAY <= last + 3600);
  const out: PlanSetup[] = [];
  const r = (x: Candle) => x.high - x.low;
  let at = 0;
  for (let k = 6; k < d1.length; k++) {
    const bar = d1[k];
    if (!(r(bar) > 0) || !d1.slice(k - 6, k).every((x) => r(bar) < r(x))) continue;
    const next = bar.time + DAY;
    while (at < h1.length && h1[at].time < next) at++;
    let brk: Candle | undefined;
    for (let j = at; j < h1.length && h1[j].time < next + DAY; j++)
      if (h1[j].close > bar.high || h1[j].close < bar.low) {
        brk = h1[j];
        break;
      }
    if (!brk) continue;
    const up = brk.close > bar.high;
    const stop = up ? bar.low : bar.high;
    out.push(
      make(
        NR7,
        "Breakout",
        up ? "long" : "short",
        brk.time,
        brk.close,
        stop,
        brk.close + 2 * (brk.close - stop),
        { partialR: null, trailR: null, trailFromStart: false, exitBy: nyCloseAfter(brk.time + 3600) * 1000 },
        `First 1H close ${up ? "above" : "below"} the narrowest daily range of 7 days (${fmt(bar.low)}–${fmt(bar.high)}).`,
        [`NR7 day ${fmt(bar.low)}–${fmt(bar.high)}`, "Target 2R", "Closes by the New York close"],
      ),
    );
  }
  return out;
}

// ---------- Turtle 55/20 ----------

/**
 * The Turtles' System 2, on daily closes (the original entered on an intraday stop order; this one waits
 * for the close, like the other plans). A close above the prior 55 days' high buys; one below their low
 * sells. The stop starts 2N away, N being ATR(20), and moves up to the 20-day low (down to the 20-day high
 * for a short) each day, which is the Turtles' exit. No adding to the position and no fixed target.
 */
export function turtle(d1All: Candle[], nowSec: number, scan = 5, v: BreakoutVariant = {}): PlanSetup[] {
  const days = v.entryDays ?? 55;
  const mult = v.stopAtr ?? 2;
  const exit = v.exitDays ?? 20;
  const d1 = closedBars(d1All, DAY, nowSec);
  if (d1.length < days + 2) return [];
  const n = atr(d1, 20);
  const out: PlanSetup[] = [];
  for (let k = Math.max(days, d1.length - scan); k < d1.length; k++) {
    const win = d1.slice(k - days, k);
    const hi = Math.max(...win.map((x) => x.high));
    const lo = Math.min(...win.map((x) => x.low));
    const bar = d1[k];
    if (!Number.isFinite(n[k])) continue;
    const up = bar.close > hi;
    if (!up && !(bar.close < lo)) continue;
    const s = up ? 1 : -1;
    out.push(
      make(
        TURTLE,
        "Breakout",
        up ? "long" : "short",
        bar.time,
        bar.close,
        bar.close - s * mult * n[k],
        null,
        { partialR: null, trailR: null, trailFromStart: false, exitBy: null, channel: exit },
        `Daily close ${up ? "above the 55-day high" : "below the 55-day low"} (${fmt(up ? hi : lo)}).`,
        [
          `55-day ${up ? "high" : "low"} ${fmt(up ? hi : lo)}`,
          `Stop 2N = 2× ATR(20) = ${fmt(2 * n[k])}`,
          `Exit at the 20-day ${up ? "low" : "high"}`,
        ],
      ),
    );
  }
  return out;
}

/** The exit channel's level for a trade: the lowest low (highest high for a short) of the last `days` closed days. */
export function channelLevel(side: 1 | -1, d1All: Candle[], nowSec: number, days: number): number | null {
  const d1 = closedBars(d1All, DAY, nowSec);
  if (d1.length < days) return null;
  const win = d1.slice(-days);
  return side > 0 ? Math.min(...win.map((x) => x.low)) : Math.max(...win.map((x) => x.high));
}

// ---------- all of them ----------

export interface PlanBars {
  m15: Candle[];
  h1: Candle[];
  h4: Candle[];
  d1: Candle[];
}

export function planSetups(
  bars: PlanBars,
  nowSec: number,
  rules: PlanRules,
): { setups: PlanSetup[]; waiting: Partial<Record<DeskPlanName, string>> } {
  const tp = trendPullback(bars.h1, bars.h4, nowSec);
  return {
    setups: [
      ...tp.setups,
      ...londonRange(bars.m15, bars.d1, nowSec, rules),
      ...dailyBreakout(bars.d1, nowSec),
      ...turtle(bars.d1, nowSec),
    ],
    waiting: tp.waiting ? { [TREND_PULLBACK]: tp.waiting } : {},
  };
}

/** Saved bars plus fresh ones: the fresh copy of a bar wins, oldest first, at most `max` kept. */
export function mergeBars(saved: Candle[], fresh: Candle[], max = 400): Candle[] {
  const by = new Map<number, Candle>();
  for (const k of saved) by.set(k.time, k);
  for (const k of fresh) by.set(k.time, k);
  const out = [...by.values()].sort((a, b) => a.time - b.time);
  return out.length > max ? out.slice(out.length - max) : out;
}

/** 4H bars from whatever finer bars there are, aligned to 00, 04, 08 … UTC. */
export const toH4 = (c: Candle[]) => fold(c, H4);

// ---------- news ----------

const BIG_US = /\b(CPI|Non-Farm|NFP|FOMC|Federal Funds Rate)\b/i;

/** True for US CPI, non-farm payrolls and FOMC releases (statement, rate decision, press conference, minutes). */
export const isBigUsNews = (e: Pick<CalendarEvent, "currency" | "title">) =>
  e.currency === "USD" && BIG_US.test(e.title);

/** The big US release within `minutes` either side of `at` (ms), if any. */
export function newsBlackout(events: CalendarEvent[], at: number, minutes: number): CalendarEvent | null {
  if (minutes <= 0) return null;
  return events.find((e) => isBigUsNews(e) && Math.abs(e.time - at) <= minutes * 60_000) ?? null;
}

// ---------- sizing ----------

const OZ_PER_LOT = 100;

/** Lots that risk `riskPct` of `balance` between entry and stop, rounded down to 0.01; 0 when below that. */
export function riskLots(balance: number, riskPct: number, entry: number, stop: number): number {
  const perLot = Math.abs(entry - stop) * OZ_PER_LOT;
  if (!(perLot > 0) || !(balance > 0)) return 0;
  return Math.floor(((balance * riskPct) / 100 / perLot) * 100) / 100;
}

/** The management a filled plan trade carries, measured from the actual fill. */
export function manageFor(spec: PlanSpec, side: 1 | -1, entry: number, stop: number, lots: number): Manage {
  const r = Math.abs(entry - stop);
  return {
    r,
    partialAt: spec.partialR === null ? null : round(entry + side * spec.partialR * r),
    partialDone: false,
    trail: spec.trailR === null ? null : spec.trailR * r,
    trailFromStart: spec.trailFromStart,
    best: entry,
    exitBy: spec.exitBy,
    banked: 0,
    lots0: lots,
    through: 0,
    channel: spec.channel ?? null,
  };
}
