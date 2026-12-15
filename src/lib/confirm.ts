import { last, lastFinite, macd, sessionVwap } from "./analysis";
import { ema, rsi } from "./strategies/indicators";
import { structure, swings } from "./strategies/structure";
import type { Candle } from "./types";

export interface Check {
  label: string;
  ok: boolean;
}

/**
 * Six independent reads that agree, or not, with a trade's direction: trend (EMA 20/50 and 200),
 * momentum (RSI, MACD), fair value (session VWAP) and the hourly structure.
 */
export function confirmations(c: Candle[], h1: Candle[], dir: "long" | "short"): Check[] {
  if (c.length < 30) return [];
  const closes = c.map((k) => k.close);
  const price = last(closes)!;
  const e20 = lastFinite(ema(closes, 20));
  const e50 = lastFinite(ema(closes, 50));
  const e200 = lastFinite(ema(closes, 200));
  const r = lastFinite(rsi(closes, 14));
  const hist = lastFinite(macd(closes).hist);
  const vwap = lastFinite(sessionVwap(c));
  const trend = h1.length >= 30 ? structure(h1, swings(h1, 2), 2).trend : "range";
  const L = dir === "long";
  const out: Check[] = [];
  if (Number.isFinite(e20) && Number.isFinite(e50))
    out.push({ label: L ? "EMA 20 above EMA 50" : "EMA 20 below EMA 50", ok: L ? e20 > e50 : e20 < e50 });
  if (Number.isFinite(e200))
    out.push({ label: L ? "Price above EMA 200" : "Price below EMA 200", ok: L ? price > e200 : price < e200 });
  if (Number.isFinite(r)) out.push({ label: `RSI ${Math.round(r)}`, ok: L ? r > 50 && r < 75 : r < 50 && r > 25 });
  if (Number.isFinite(hist))
    out.push({ label: L ? "MACD histogram positive" : "MACD histogram negative", ok: L ? hist > 0 : hist < 0 });
  if (Number.isFinite(vwap))
    out.push({ label: L ? "Price above VWAP" : "Price below VWAP", ok: L ? price > vwap : price < vwap });
  out.push({
    label: trend === "range" ? "1H structure ranging" : `1H structure ${trend === "up" ? "bullish" : "bearish"}`,
    ok: L ? trend === "up" : trend === "down",
  });
  return out;
}
