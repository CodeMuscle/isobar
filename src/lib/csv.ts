import { primarySession, SESSION_LABEL, strategyOf } from "./account";
import type { ClosedTrade } from "./desk";
import { istFields, pad2 } from "./time";

/** Splits CSV text into rows, honouring quotes. The delimiter is guessed from the first line. */
export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^﻿/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const counts = [",", ";", "\t"].map((d) => [d, firstLine.split(d).length] as const);
  const delim = counts.sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (q) {
      if (ch === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows.map((r) => r.map((c) => c.trim()));
}

const COLS = {
  opened: ["open time", "opened", "time", "entry time", "open date", "date", "opened (ist)"],
  side: ["type", "side", "direction", "action"],
  symbol: ["symbol", "item", "instrument", "market"],
  lots: ["volume", "lots", "lot", "size", "quantity"],
  entry: ["open price", "entry price", "entry", "price"],
  stop: ["s / l", "s/l", "sl", "stop", "stop loss", "stop-loss"],
  target: ["t / p", "t/p", "tp", "take profit", "take-profit", "target"],
  closed: ["close time", "closed", "exit time", "close date", "closed (ist)"],
  exit: ["close price", "exit price", "exit"],
  pnl: ["profit", "p/l", "pnl", "net profit", "result"],
  strategy: ["strategy", "setup"],
  note: ["notes", "note", "comment"],
} as const;
type Col = keyof typeof COLS;

/** Where the file's times come from: they are read as this offset from UTC, in minutes. */
export const TIMEZONES = { ist: 330, utc: 0, server2: 120, server3: 180 } as const;

function parseTime(s: string, offsetMin: number): number | null {
  if (!s) return null;
  // ISO with an explicit zone: trust it.
  if (/T.*(Z|[+-]\d\d:?\d\d)$/.test(s)) {
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : null;
  }
  // 2026.12.14 12:30[:00], 2026-12-14 12:30, 14/12/2026 12:30
  let m = s.match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else {
    m = s.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return null;
    [d, mo, y] = [+m[1], +m[2], +m[3]];
  }
  const utc = Date.UTC(y, mo - 1, d, +m[4], +m[5], +(m[6] ?? 0));
  return Number.isFinite(utc) ? utc - offsetMin * 60_000 : null;
}

const num = (s: string | undefined) => {
  if (s === undefined || s.trim() === "") return null;
  const v = Number(s.replace(/[\s,$]/g, "").replace(/^−/, "-"));
  return Number.isFinite(v) ? v : null;
};

export interface ImportResult {
  trades: ClosedTrade[];
  skipped: { row: number; why: string }[];
  /** Rows for symbols other than gold. */
  otherSymbols: number;
}

/**
 * Reads closed gold trades from an MT5 or broker export. Columns are matched by header name;
 * when there are two "Price" columns (MT5's history), the first is the entry and the second the exit.
 */
export function importTrades(text: string, offsetMin: number, makeId: () => string): ImportResult {
  const rows = parseCsv(text);
  const out: ImportResult = { trades: [], skipped: [], otherSymbols: 0 };
  const hi = rows.findIndex(
    (r) =>
      r.some((c) => /^(symbol|item|instrument)$/i.test(c)) && r.some((c) => /^(type|side|direction|action)$/i.test(c)),
  );
  if (hi < 0) {
    out.skipped.push({ row: 1, why: "No header row with Symbol and Type columns" });
    return out;
  }
  const head = rows[hi].map((h) => h.toLowerCase().replace(/\s+/g, " ").trim());
  const idx: Partial<Record<Col, number>> = {};
  (Object.keys(COLS) as Col[]).forEach((k) => {
    for (const name of COLS[k]) {
      const i = head.indexOf(name);
      if (i >= 0 && !Object.values(idx).includes(i)) {
        idx[k] = i;
        break;
      }
    }
  });
  const prices = head.map((h, i) => (h === "price" ? i : -1)).filter((i) => i >= 0);
  if (prices.length >= 2) {
    idx.entry = prices[0];
    idx.exit ??= prices[1];
  }
  const times = head.map((h, i) => (h === "time" ? i : -1)).filter((i) => i >= 0);
  if (times.length >= 2) {
    idx.opened = times[0];
    idx.closed ??= times[1];
  }

  for (let r = hi + 1; r < rows.length; r++) {
    const row = rows[r];
    const get = (k: Col) => (idx[k] !== undefined ? row[idx[k]!] : undefined);
    const sym = (get("symbol") ?? "").toUpperCase();
    if (!sym) continue;
    if (!/XAU|GOLD/.test(sym)) {
      out.otherSymbols++;
      continue;
    }
    const type = (get("side") ?? "").toLowerCase();
    const side = /buy|long/.test(type) ? 1 : /sell|short/.test(type) ? -1 : 0;
    if (!side) {
      out.skipped.push({ row: r + 1, why: `Type "${get("side") ?? ""}" is not a buy or sell` });
      continue;
    }
    const lots = num(get("lots"));
    const entry = num(get("entry"));
    const exit = num(get("exit"));
    const openedAt = parseTime(get("opened") ?? "", offsetMin);
    const closedAt = parseTime(get("closed") ?? "", offsetMin) ?? openedAt;
    if (!lots || lots <= 0 || !entry || entry <= 0 || !exit || exit <= 0 || openedAt === null || closedAt === null) {
      out.skipped.push({ row: r + 1, why: "Missing lots, prices or times" });
      continue;
    }
    const stop = num(get("stop"));
    const target = num(get("target"));
    const pnl = num(get("pnl")) ?? (exit - entry) * side * lots * 100;
    out.trades.push({
      id: makeId(),
      symbol: "XAUUSD",
      side: side as 1 | -1,
      lots,
      entry,
      exit,
      stop: stop && stop > 0 ? stop : null,
      target: target && target > 0 ? target : null,
      openedAt,
      closedAt,
      pnl,
      reason: "import",
      origin: "import",
      strategy: get("strategy") || undefined,
      note: get("note") || undefined,
    });
  }
  return out;
}

const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
/** 2026-12-14 15:30:00, read as IST: sorts as text and imports back with the IST zone. */
export const istStamp = (ms: number) => {
  const d = istFields(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
};
const ist = istStamp;

/** A CSV report of closed trades, times in IST. */
export function exportTrades(trades: ClosedTrade[]): string {
  const head = [
    "Opened (IST)",
    "Closed (IST)",
    "Side",
    "Symbol",
    "Lots",
    "Entry",
    "Exit",
    "Stop loss",
    "Take profit",
    "P/L",
    "Strategy",
    "Session",
    "Reason",
    "Notes",
  ];
  const rows = [...trades]
    .sort((a, b) => a.openedAt - b.openedAt)
    .map((t) => [
      ist(t.openedAt),
      ist(t.closedAt),
      t.side === 1 ? "BUY" : "SELL",
      t.symbol,
      t.lots.toFixed(2),
      String(t.entry),
      String(t.exit),
      t.stop !== null ? String(t.stop) : "",
      t.target !== null ? String(t.target) : "",
      t.pnl.toFixed(2),
      strategyOf(t),
      SESSION_LABEL[primarySession(t.openedAt)],
      t.reason ?? "manual",
      t.note ?? "",
    ]);
  return [head, ...rows].map((r) => r.map(esc).join(",")).join("\n");
}
