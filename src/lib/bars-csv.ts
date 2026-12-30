import type { Candle } from "./types";

/**
 * Reads gold price bars from the CSV exports people actually have:
 * - MT5 "Export bars" (tab separated, <DATE> <TIME> <OPEN> … headers, broker server time)
 * - HistData.com ASCII (YYYYMMDD HHMMSS;open;high;low;close;volume, fixed EST = UTC−5)
 * - Dukascopy's web export (Gmt time,Open,High,Low,Close,Volume with DD.MM.YYYY dates, UTC)
 * - dukascopy-node / generic (timestamp or date[,time],open,high,low,close)
 * Fed one line at a time, so files of hundreds of megabytes stream through without loading whole.
 */

export type BarFormat = "mt5" | "histdata" | "dukascopy" | "generic";

export const BAR_TIMEZONES = {
  utc: { label: "UTC / GMT", min: 0 },
  server2: { label: "Broker server UTC+2", min: 120 },
  server3: { label: "Broker server UTC+3", min: 180 },
  est: { label: "EST, no daylight saving (HistData)", min: -300 },
  ist: { label: "IST (UTC+5:30)", min: 330 },
} as const;
export type BarTz = keyof typeof BAR_TIMEZONES;

export interface BarParseResult {
  bars: Candle[];
  format: BarFormat | null;
  skipped: number;
  /** Most common gap between bars, seconds. */
  tfSeconds: number | null;
  /** The zone the file's own format implies, when it says (Dukascopy and HistData do). */
  impliedTz: BarTz | null;
  /** Rows whose time carried its own zone (ISO with Z or an offset, or epoch numbers). */
  zoned: boolean;
}

interface Cols {
  time: number;
  date: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

const norm = (s: string) => s.toLowerCase().replace(/[<>"]/g, "").trim();
const TIME_NAMES = ["gmt time", "local time", "datetime", "date time", "timestamp", "time", "date"];

function headerCols(cells: string[]): Cols | null {
  const n = cells.map(norm);
  const find = (...names: string[]) => n.findIndex((c) => names.includes(c));
  const open = find("open", "o");
  const high = find("high", "h");
  const low = find("low", "l");
  const close = find("close", "c");
  if ([open, high, low, close].some((i) => i < 0)) return null;
  const date = find("date", "day");
  const timeOnly = find("time");
  const combined = n.findIndex((c) => TIME_NAMES.includes(c) && c !== "date" && c !== "time");
  if (combined >= 0) return { time: combined, date: -1, open, high, low, close };
  if (date >= 0 && timeOnly >= 0) return { time: timeOnly, date, open, high, low, close };
  if (date >= 0) return { time: date, date: -1, open, high, low, close };
  if (timeOnly >= 0) return { time: timeOnly, date: -1, open, high, low, close };
  return null;
}

/**
 * Parses a date (and optional time) to epoch seconds. Text without a zone is read in `offsetMin`.
 * Returns [seconds, hadOwnZone] or null.
 */
export function parseBarTime(text: string, offsetMin: number): [number, boolean] | null {
  const s = text.trim();
  if (/^\d{10}(\.\d+)?$/.test(s)) return [Math.floor(Number(s)), true];
  if (/^\d{13}$/.test(s)) return [Math.floor(Number(s) / 1000), true];
  if (/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:?\d\d)$/.test(s)) {
    const t = Date.parse(s);
    return Number.isFinite(t) ? [Math.floor(t / 1000), true] : null;
  }
  let y: number, mo: number, d: number, rest: string;
  let m = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})[ T]?(.*)$/.exec(s);
  if (m) [y, mo, d, rest] = [+m[1], +m[2], +m[3], m[4]];
  else if ((m = /^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})[ T]?(.*)$/.exec(s)))
    [d, mo, y, rest] = [+m[1], +m[2], +m[3], m[4]]; // Dukascopy writes DD.MM.YYYY
  else if ((m = /^(\d{4})(\d\d)(\d\d)\s*(.*)$/.exec(s))) [y, mo, d, rest] = [+m[1], +m[2], +m[3], m[4]];
  else return null;
  let hh = 0,
    mi = 0,
    ss = 0;
  const r = rest.trim().replace(/\s*(GMT|UTC)([+-]\d{4})?$/i, "");
  if (r) {
    const t = /^(\d{1,2}):(\d\d)(?::(\d\d)(?:\.\d+)?)?$/.exec(r) ?? /^(\d\d)(\d\d)(\d\d)?$/.exec(r);
    if (!t) return null;
    [hh, mi, ss] = [+t[1], +t[2], +(t[3] ?? 0)];
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mi > 59 || ss > 59) return null;
  return [Date.UTC(y, mo - 1, d, hh, mi, ss) / 1000 - offsetMin * 60, false];
}

export class BarParser {
  private cols: Cols | null = null;
  private format: BarFormat | null = null;
  private started = false;
  private delim = ",";
  private skipped = 0;
  private zoned = false;
  private readonly byTime = new Map<number, Candle>();

  /** With a sink, each bar goes to it as it is read instead of being kept: for files too big to hold. */
  constructor(
    private readonly offsetMin: number,
    private readonly sink?: (bar: Candle) => void,
  ) {}

  /** The format and the zone it implies, once the first line has been seen. */
  get detected(): { format: BarFormat | null; impliedTz: BarTz | null } {
    return {
      format: this.format,
      impliedTz: this.format === "dukascopy" ? "utc" : this.format === "histdata" ? "est" : null,
    };
  }

  push(rawLine: string) {
    const line = rawLine.replace(/^﻿/, "").trim();
    if (!line) return;
    if (!this.started) {
      this.started = true;
      this.delim = ["\t", ";", ","].map((d) => [d, line.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
      const cells = line.split(this.delim);
      if (/[a-z]/i.test(line.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, "").replace(/GMT|UTC/gi, ""))) {
        this.cols = headerCols(cells);
        const n = cells.map(norm);
        this.format = line.includes("<DATE>") ? "mt5" : n.includes("gmt time") ? "dukascopy" : "generic";
        if (!this.cols) this.skipped++;
        return;
      }
      if (/^\d{8} \d{6};/.test(line)) {
        this.format = "histdata";
        this.cols = { time: 0, date: -1, open: 1, high: 2, low: 3, close: 4 };
      } else {
        this.format = "generic";
        // date,time,o,h,l,c (MT4 style) when the second cell is a clock time; else time,o,h,l,c
        this.cols = /^\d{1,2}:\d\d/.test(cells[1] ?? "")
          ? { time: 1, date: 0, open: 2, high: 3, low: 4, close: 5 }
          : { time: 0, date: -1, open: 1, high: 2, low: 3, close: 4 };
      }
    }
    if (!this.cols) return;
    const c = line.split(this.delim).map((x) => x.trim().replace(/^"|"$/g, ""));
    const when = this.cols.date >= 0 ? `${c[this.cols.date]} ${c[this.cols.time]}` : c[this.cols.time];
    const t = when ? parseBarTime(when, this.offsetMin) : null;
    const [o, h, l, cl] = [c[this.cols.open], c[this.cols.high], c[this.cols.low], c[this.cols.close]].map(Number);
    if (!t || ![o, h, l, cl].every((v) => Number.isFinite(v) && v > 0) || h < l) {
      this.skipped++;
      return;
    }
    if (t[1]) this.zoned = true;
    // Dukascopy pads closed hours with flat zero-volume bars; leave them out.
    if (this.format === "dukascopy" && o === h && h === l && l === cl && Number(c[5] ?? 1) === 0) return;
    const bar = { time: t[0], open: o, high: Math.max(h, o, cl), low: Math.min(l, o, cl), close: cl };
    if (this.sink) this.sink(bar);
    else this.byTime.set(t[0], bar);
  }

  result(): BarParseResult {
    const bars = [...this.byTime.values()].sort((a, b) => a.time - b.time);
    return { bars, ...this.detected, skipped: this.skipped, tfSeconds: commonGap(bars), zoned: this.zoned };
  }
}

/** The most common gap between consecutive bars, seconds. */
export function commonGap(bars: Candle[]): number | null {
  const counts = new Map<number, number>();
  for (let i = 1; i < Math.min(bars.length, 5000); i++) {
    const g = bars[i].time - bars[i - 1].time;
    if (g > 0) counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  let best: number | null = null;
  for (const [g, n] of counts) if (best === null || n > counts.get(best)!) best = g;
  return best;
}

export function parseBars(text: string, offsetMin: number): BarParseResult {
  const p = new BarParser(offsetMin);
  for (const line of text.split(/\r?\n/)) p.push(line);
  return p.result();
}
