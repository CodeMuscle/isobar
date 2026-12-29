import { pnlAt } from "./account";
import type { Position } from "./desk";
import { formatNumber } from "./format";
import { instrumentMeta } from "./instruments";
import { tpsOf } from "./tp-levels";

/** A trade's live numbers, for the chart's labels and the Live trades panel. */
export interface TradeView {
  /** Floating profit or loss at the price, with any part already taken. */
  pnl: number | null;
  /** The move from entry in R (one R = the entry-to-stop distance at entry), or null without a stop. */
  r: number | null;
  /** Planned reward to risk: target distance over stop distance. */
  rr: number | null;
  /** Dollars lost from here if the stop is hit (0 once the stop locks in profit), or null without a stop. */
  risk: number | null;
  /** Price distance to the stop and to the target, or null. */
  toStop: number | null;
  toTarget: number | null;
  tps: readonly number[] | null;
  tpHit: number;
}

/** One R in price: saved by a desk plan, else the current stop's distance while it is still on the losing side. */
export function rUnit(p: Pick<Position, "side" | "entry" | "stop" | "manage">): number | null {
  if (p.manage?.r) return p.manage.r;
  if (p.stop === null) return null;
  const d = (p.entry - p.stop) * p.side;
  return d > 0 ? d : null;
}

export function tradeView(p: Position, price: number | null): TradeView {
  const unit = rUnit(p);
  const stopD = p.stop === null ? null : Math.abs(p.entry - p.stop);
  const rr =
    p.target !== null && stopD && (p.entry - p.stop!) * p.side > 0 ? Math.abs(p.target - p.entry) / stopD : null;
  if (price === null)
    return { pnl: null, r: null, rr, risk: null, toStop: null, toTarget: null, tps: tpsOf(p), tpHit: p.tpHit ?? 0 };
  const pnl = pnlAt(p, price) + (p.manage?.banked ?? 0);
  return {
    pnl,
    r: unit ? ((price - p.entry) * p.side) / unit : null,
    rr,
    risk: p.stop === null ? null : Math.max(0, -pnlAt(p, p.stop)),
    toStop: p.stop === null ? null : Math.abs(price - p.stop),
    toTarget: p.target === null ? null : Math.abs(p.target - price),
    tps: tpsOf(p),
    tpHit: p.tpHit ?? 0,
  };
}

export type LineKind = "entry" | "stop" | "target" | "tp";

export interface TradeLine {
  key: string;
  kind: LineKind;
  price: number;
  title: string;
}

/**
 * The lines a trade draws on the chart. Every trade shows its entry, stop and target; the trade picked in the panel
 * (`full`) also shows TP1 and TP2, and TP3 when it is not the target itself.
 */
export function tradeLines(p: Position, full: boolean): TradeLine[] {
  const side = p.side > 0 ? "BUY" : "SELL";
  const who = p.strategy ? ` · ${p.strategy}` : "";
  const out: TradeLine[] = [
    { key: `${p.id}:entry`, kind: "entry", price: p.entry, title: `${side} ${p.lots.toFixed(2)}${full ? who : ""}` },
  ];
  if (p.stop !== null) out.push({ key: `${p.id}:stop`, kind: "stop", price: p.stop, title: "SL" });
  if (p.target !== null) out.push({ key: `${p.id}:target`, kind: "target", price: p.target, title: "TP" });
  const tps = tpsOf(p);
  if (full && tps)
    tps.forEach((v, i) => {
      if (p.target !== null && Math.abs(v - p.target) < 0.005) return;
      out.push({ key: `${p.id}:tp${i + 1}`, kind: "tp", price: v, title: `TP${i + 1}` });
    });
  return out;
}

/** Half the size, rounded down to the lot step, or null when the trade is too small to split. */
export function halfLots(lots: number): number | null {
  const half = Math.floor((lots / 2) * 100 + 1e-9) / 100;
  return half >= 0.01 && lots - half >= 0.01 - 1e-9 ? half : null;
}

/** What a move of the stop or target means, in words: "SL 3,610.00 · risk $250.00 (0.5R)". */
export function moveText(p: Position, field: "stop" | "target", price: number): string {
  const d = instrumentMeta(p.symbol).decimals;
  const at = pnlAt(p, price);
  const unit = rUnit(p);
  const r = unit ? ((price - p.entry) * p.side) / unit : null;
  const money = `${at >= 0 ? "+" : "−"}$${formatNumber(Math.abs(at), 2)}`;
  const rTxt = r === null ? "" : ` (${r >= 0 ? "+" : "−"}${Math.abs(r).toFixed(2)}R)`;
  return `${field === "stop" ? "SL" : "TP"} ${formatNumber(price, d)} · ${money} if hit${rTxt}`;
}
