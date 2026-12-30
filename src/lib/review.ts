import { z } from "zod";
import type { BtTrade } from "./backtest";
import { BarParser, commonGap } from "./bars-csv";
import type { Candle } from "./types";

/**
 * The daily strategy review: gold's 5M history kept by month on the server, every strategy backtested on all of
 *  it each day, and a verdict for each from fixed rules. The owner applies the verdicts; nothing switches by itself.
 */

/** "2026-11" for a bar time in seconds (UTC). */
export const monthOf = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 7);
export const MONTH_RE = /^(19|20)\d{2}-(0[1-9]|1[0-2])$/;
/** A month of 5M bars holds at most 31 × 288. */
export const MAX_MONTH_BARS = 31 * 288;

const px = (v: number) => String(Math.round(v * 100) / 100);

/** One bar per line: "time,open,high,low,close", time in seconds. */
export function encodeBars(bars: Candle[]): string {
  return bars.map((b) => `${b.time},${px(b.open)},${px(b.high)},${px(b.low)},${px(b.close)}`).join("\n");
}

/** The bars in `text`, or null if any line is malformed. */
export function decodeBars(text: string): Candle[] | null {
  const out: Candle[] = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    const p = line.split(",");
    if (p.length !== 5) return null;
    const [time, open, high, low, close] = p.map(Number);
    if (![time, open, high, low, close].every(Number.isFinite) || time % 300 !== 0) return null;
    if (!(low > 0 && low <= Math.min(open, close) && high >= Math.max(open, close))) return null;
    out.push({ time, open, high, low, close });
  }
  return out;
}

/** Both sets of bars, sorted, one per time; `incoming` wins where both have a bar. */
export function mergeBars(existing: Candle[], incoming: Candle[]): Candle[] {
  const m = new Map(existing.map((b) => [b.time, b]));
  for (const b of incoming) m.set(b.time, b);
  return [...m.values()].sort((a, b) => a.time - b.time);
}

/** Bars grouped by month. */
export function byMonth(bars: Candle[]): Map<string, Candle[]> {
  const m = new Map<string, Candle[]>();
  for (const b of bars) {
    const k = monthOf(b.time);
    const list = m.get(k);
    if (list) list.push(b);
    else m.set(k, [b]);
  }
  return m;
}

/** HistData's minute files give New York standard time all year (UTC−5). */
const HISTDATA_OFFSET_SEC = 5 * 3600;

/** Adds a 1- or 5-minute bar (UTC seconds, in time order) to the 5M bar it falls in. */
function foldInto(into: Map<number, Candle>, t: number, o: number, hi: number, lo: number, c: number) {
  const k = t - (t % 300);
  const b = into.get(k);
  // Bars come in time order within a file, so the first one opens the 5M bar and the last one closes it.
  if (!b) into.set(k, { time: k, open: o, high: hi, low: lo, close: c });
  else {
    b.high = Math.max(b.high, hi);
    b.low = Math.min(b.low, lo);
    b.close = c;
  }
}

const HISTDATA_MT = /^(\d{4})\.(\d{2})\.(\d{2}),(\d{2}):(\d{2}),(.*)$/;
const HISTDATA_ASCII = /^(\d{4})(\d{2})(\d{2}) (\d{2})(\d{2})\d{2};(.*)$/;

/** One HistData 1-minute line into `into`: true if used, false if not a usable HistData line. */
function foldHistDataLine(line: string, into: Map<number, Candle>): boolean {
  const mt = HISTDATA_MT.exec(line);
  const m = mt ?? HISTDATA_ASCII.exec(line);
  if (!m) return false;
  const [y, mo, d, h, mi] = m.slice(1, 6).map(Number);
  const [o, hi, lo, c] = m[6]
    .split(mt ? "," : ";")
    .slice(0, 4)
    .map(Number);
  if (![o, hi, lo, c].every(Number.isFinite) || !(lo > 0 && lo <= Math.min(o, c) && hi >= Math.max(o, c))) return false;
  foldInto(into, Date.UTC(y, mo - 1, d, h, mi) / 1000 + HISTDATA_OFFSET_SEC, o, hi, lo, c);
  return true;
}

/**
 * Folds HistData 1-minute lines into `into` (5M bars by time in seconds). Takes both of its formats:
 * MetaTrader ("2017.01.02,18:01,o,h,l,c,v") and ASCII ("20170102 180100;o;h;l;c;v"). Returns how many lines it used
 * and skipped.
 */
export function foldHistData(text: string, into: Map<number, Candle>): { used: number; skipped: number } {
  let used = 0;
  let skipped = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (foldHistDataLine(line, into)) used++;
    else skipped++;
  }
  return { used, skipped };
}

/**
 * Reads one price-history file a line at a time into 5M bars, so files of hundreds of megabytes never load whole.
 * Takes HistData's 1-minute files and Dukascopy's 1- or 5-minute CSVs: dukascopy-node's (timestamp in ms) and
 * Dukascopy's web export ("Gmt time"). Both of Dukascopy's are UTC; a CSV whose zone isn't known is refused.
 */
export class HistoryReader {
  private mode: "histdata" | "csv" | null = null;
  private csv: BarParser | null = null;
  private times: number[] = [];
  used = 0;
  skipped = 0;

  constructor(private readonly into: Map<number, Candle>) {}

  push(raw: string) {
    const line = raw.replace(/^\uFEFF/, "").trim();
    if (!line) return;
    if (!this.mode) {
      this.mode = HISTDATA_MT.test(line) || HISTDATA_ASCII.test(line) ? "histdata" : "csv";
      if (this.mode === "csv")
        this.csv = new BarParser(0, (b) => {
          if (this.times.length < 5000) this.times.push(b.time);
          foldInto(this.into, b.time, b.open, b.high, b.low, b.close);
          this.used++;
        });
    }
    if (this.mode === "histdata") {
      if (foldHistDataLine(line, this.into)) this.used++;
      else this.skipped++;
    } else this.csv!.push(line);
  }

  /** Why the file can't be used, or null. Call after the last line. */
  problem(name: string): string | null {
    if (this.mode === "csv") {
      const { format, impliedTz } = this.csv!.detected;
      const r = this.csv!.result();
      if (!this.used) return `${name} has no price bars Isobar can read`;
      if (format !== "dukascopy" && impliedTz !== "utc" && !r.zoned)
        return `${name}: the times carry no time zone. Use dukascopy-node's CSV (times in milliseconds) or Dukascopy's own export`;
      const gap = commonGap(this.times.map((time) => ({ time, open: 0, high: 0, low: 0, close: 0 })));
      if (gap !== null && gap > 300) return `${name} has ${Math.round(gap / 60)}-minute bars; send 1- or 5-minute bars`;
      return null;
    }
    return this.used ? null : `${name} has no HistData one-minute lines`;
  }
}

// ----- Results and verdicts -----

export const REVIEW_COSTS = { balance: 50_000, riskPct: 0.5, spread: 0.2, commission: 7, slippage: 0.05 };

/** The bar a strategy must clear to be kept, in the words the page shows. */
export const KEEP_RULES = {
  minTrades: 60,
  minProfitFactor: 1.2,
  minProfitableYears: 0.6,
  maxDrawdownPct: 25,
};
/** A strategy that misses the bar but has had a clear edge over the last three years is watched, not dropped. */
export const WATCH_RECENT_AVG_R = 0.05;
export const WATCH_FLOOR_AVG_R = -0.05;

export const verdictSchema = z.enum(["keep", "watch", "off"]);
export type Verdict = z.infer<typeof verdictSchema>;

export const reviewStrategySchema = z.object({
  name: z.string().max(80),
  group: z.enum(["Desk plan", "Gold setup", "Scanner", "Backtest only"]),
  /** False for plans the bot can't trade (backtest only). */
  traded: z.boolean(),
  from: z.number(),
  to: z.number(),
  trades: z.number(),
  winRate: z.number(),
  profitFactor: z.number(),
  avgR: z.number(),
  totalR: z.number(),
  maxDrawdownPct: z.number(),
  returnPct: z.number(),
  profitableYears: z.number(),
  years: z.number(),
  recentR: z.number(),
  recentTrades: z.number(),
  last12R: z.number(),
  byYear: z.array(z.object({ year: z.number(), r: z.number(), trades: z.number() })).max(40),
  verdict: verdictSchema,
  reasons: z.array(z.string().max(200)).max(10),
  error: z.string().max(300).optional(),
  /** The running total in R, sampled to at most CURVE_POINTS points: [entry time in ms, total R so far]. */
  curve: z
    .array(z.tuple([z.number(), z.number()]))
    .max(200)
    .optional(),
});
export type ReviewStrategy = z.infer<typeof reviewStrategySchema>;

export const reviewReportSchema = z.object({
  generatedAt: z.number(),
  dataFrom: z.number(),
  dataTo: z.number(),
  bars: z.number(),
  durationSec: z.number(),
  strategies: z.array(reviewStrategySchema).max(60),
});
export type ReviewReport = z.infer<typeof reviewReportSchema>;

/** A review on less history than this is not trusted: it isn't stored, and an old one can't be applied. */
export const MIN_REVIEW_YEARS = 3;
const YEAR_MS = 365.25 * 86_400_000;

/** Why a report covers too little history to act on, or null when it covers enough. */
export function historyShortfall(r: Pick<ReviewReport, "dataFrom" | "dataTo">): string | null {
  const years = (r.dataTo - r.dataFrom) / YEAR_MS;
  if (years >= MIN_REVIEW_YEARS) return null;
  const months = Math.max(1, Math.round(years * 12));
  const span =
    years >= 1
      ? `${Math.min(Math.round(years * 10) / 10, MIN_REVIEW_YEARS - 0.1)} years`
      : `${months} month${months === 1 ? "" : "s"}`;
  return `This review tested only ${span} of history; it needs at least ${MIN_REVIEW_YEARS} years. Upload gold's history (HistData or Dukascopy files) on the Strategy review page`;
}

export const CURVE_POINTS = 150;

/** Every n-th point of a running total, always keeping the last. */
export function sampleCurve(times: number[], rs: number[], max = CURVE_POINTS): [number, number][] {
  const out: [number, number][] = [];
  let sum = 0;
  const step = Math.max(1, Math.ceil(rs.length / max));
  rs.forEach((r, i) => {
    sum += r;
    if ((i + 1) % step === 0 || i === rs.length - 1) out.push([times[i], Math.round(sum * 100) / 100]);
  });
  return out.slice(-max - 1);
}

const round = (v: number, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : 0);
const yearOf = (ms: number) => new Date(ms).getUTCFullYear();
/** Backtest times are seconds or milliseconds depending on the engine. */
const toMs = (t: number) => (t > 1e11 ? t : t * 1000);

/** A trade's result in R: its profit over the money it risked. */
export function tradeR(t: Pick<BtTrade, "pnl" | "entry" | "stop" | "lots">): number {
  const risk = Math.abs(t.entry - t.stop) * t.lots * 100;
  return risk > 0 ? t.pnl / risk : 0;
}

type Base = Pick<ReviewStrategy, "name" | "group" | "traded">;

/** Measures a backtest's trades and gives the verdict. `now` sets the three-year and twelve-month windows. */
export function reviewOf(base: Base, trades: BtTrade[], now: number, balance = REVIEW_COSTS.balance): ReviewStrategy {
  const rs = trades.map(tradeR);
  const pnl = trades.map((t) => t.pnl);
  const won = pnl.filter((p) => p > 0);
  const gp = won.reduce((a, b) => a + b, 0);
  const gl = -pnl.filter((p) => p <= 0).reduce((a, b) => a + b, 0);
  let eq = balance;
  let peak = eq;
  let dd = 0;
  for (const p of pnl) {
    eq += p;
    peak = Math.max(peak, eq);
    dd = Math.max(dd, (peak - eq) / peak);
  }
  const years = new Map<number, { r: number; trades: number }>();
  trades.forEach((t, i) => {
    const y = yearOf(toMs(t.entryTime));
    const v = years.get(y) ?? { r: 0, trades: 0 };
    v.r += rs[i];
    v.trades++;
    years.set(y, v);
  });
  const since = (days: number) => {
    const cut = now - days * 864e5;
    const idx = trades.map((t, i) => (toMs(t.entryTime) >= cut ? i : -1)).filter((i) => i >= 0);
    return { r: idx.reduce((a, i) => a + rs[i], 0), n: idx.length };
  };
  const recent = since(3 * 365);
  const last12 = since(365);
  const totalR = rs.reduce((a, b) => a + b, 0);
  const s: ReviewStrategy = {
    ...base,
    from: trades.length ? toMs(trades[0].entryTime) : 0,
    to: trades.length ? toMs(trades[trades.length - 1].exitTime) : 0,
    trades: trades.length,
    curve: sampleCurve(
      trades.map((t) => toMs(t.entryTime)),
      rs,
    ),
    winRate: round(trades.length ? (won.length / trades.length) * 100 : 0, 1),
    profitFactor: round(gl > 0 ? gp / gl : gp > 0 ? 99 : 0),
    avgR: round(trades.length ? totalR / trades.length : 0, 3),
    totalR: round(totalR, 1),
    maxDrawdownPct: round(dd * 100, 1),
    returnPct: round(((eq - balance) / balance) * 100, 1),
    profitableYears: [...years.values()].filter((v) => v.r > 0).length,
    years: years.size,
    recentR: round(recent.r, 1),
    recentTrades: recent.n,
    last12R: round(last12.r, 1),
    byYear: [...years.entries()]
      .sort((a, b) => a[0] - b[0])
      .slice(-40)
      .map(([year, v]) => ({ year, r: round(v.r, 1), trades: v.trades })),
    verdict: "off",
    reasons: [],
  };
  return { ...s, ...verdictOf(s) };
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** Keep, watch or switch off, with the reasons in plain words. */
export function verdictOf(
  s: Pick<
    ReviewStrategy,
    | "trades"
    | "profitFactor"
    | "avgR"
    | "profitableYears"
    | "years"
    | "recentR"
    | "recentTrades"
    | "maxDrawdownPct"
    | "error"
  >,
): { verdict: Verdict; reasons: string[] } {
  if (s.error) return { verdict: "off", reasons: [`The test failed: ${s.error}`] };
  const k = KEEP_RULES;
  const misses: string[] = [];
  if (s.trades < k.minTrades) misses.push(`Only ${s.trades} trades; it needs ${k.minTrades} to judge`);
  if (s.profitFactor < k.minProfitFactor)
    misses.push(`Profit factor ${s.profitFactor.toFixed(2)}, below ${k.minProfitFactor}`);
  if (!(s.avgR > 0)) misses.push(`Lost ${Math.abs(s.avgR).toFixed(2)}R a trade on average after costs`);
  if (s.years && s.profitableYears / s.years < k.minProfitableYears)
    misses.push(`Profitable in ${s.profitableYears} of ${s.years} years; it needs ${pct(k.minProfitableYears)}`);
  if (!(s.recentR > 0)) misses.push(`Lost money over the last three years (${s.recentR.toFixed(1)}R)`);
  if (s.maxDrawdownPct > k.maxDrawdownPct)
    misses.push(`Worst drawdown ${s.maxDrawdownPct.toFixed(0)}%, above ${k.maxDrawdownPct}%`);
  if (!misses.length) return { verdict: "keep", reasons: ["Clears every rule"] };
  const recentAvg = s.recentTrades ? s.recentR / s.recentTrades : 0;
  if (s.trades >= k.minTrades && recentAvg >= WATCH_RECENT_AVG_R && s.avgR > WATCH_FLOOR_AVG_R)
    return {
      verdict: "watch",
      reasons: [`Made ${recentAvg.toFixed(2)}R a trade over the last three years, but:`, ...misses],
    };
  return { verdict: "off", reasons: misses };
}

/** The runner's off-list after applying a report: kept strategies on, the rest the report covers off. */
export function applyVerdicts(off: string[], report: Pick<ReviewReport, "strategies">): string[] {
  const covered = new Map(report.strategies.filter((s) => s.traded).map((s) => [s.name, s.verdict]));
  const rest = off.filter((n) => !covered.has(n));
  const offNow = [...covered.entries()].filter(([, v]) => v !== "keep").map(([n]) => n);
  return [...rest, ...offNow];
}
