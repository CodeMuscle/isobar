import type { Position } from "./desk";
import { formatNumber } from "./format";

/**
 * Three take-profit levels for a trade, for display and alerts only: the trade still exits by its own target or
 * strategy rule. R is the entry-to-stop distance. TP1 = 1R and TP2 = 2R, with TP3 the trade's own target when that
 * lies beyond 2R; a nearer target is split into thirds instead. With no target, TP3 = 3R. No stop, no levels.
 */
export function tpLevels(
  side: 1 | -1,
  entry: number,
  stop: number | null,
  target: number | null,
): [number, number, number] | null {
  if (stop === null || !Number.isFinite(stop) || !Number.isFinite(entry)) return null;
  const r = Math.abs(entry - stop);
  if (r <= 0) return null;
  const at = (dist: number) => round2(entry + side * dist);
  if (target === null || !Number.isFinite(target) || (target - entry) * side <= 0) return [at(r), at(2 * r), at(3 * r)];
  const t = Math.abs(target - entry);
  return t > 2 * r ? [at(r), at(2 * r), round2(target)] : [at(t / 3), at((2 * t) / 3), round2(target)];
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** The levels saved at entry, or worked out from the trade's current stop and target if it has none saved. */
export const tpsOf = (p: Pick<Position, "side" | "entry" | "stop" | "target" | "tps">) =>
  p.tps ?? tpLevels(p.side, p.entry, p.stop, p.target);

/** How many of the levels a price (the best since entry) has reached. */
export function tpsReached(side: 1 | -1, tps: readonly number[], best: number): number {
  let n = 0;
  for (const tp of tps) if ((best - tp) * side >= 0) n++;
  return n;
}

/** "SL 3,590.00 · TP1 3,610.00 · TP2 3,620.00 · TP3 3,640.00", or the stop alone. */
export function levelsText(p: Pick<Position, "side" | "entry" | "stop" | "target" | "tps">, decimals = 2): string {
  const f = (v: number) => formatNumber(v, decimals);
  const tps = tpsOf(p);
  const sl = p.stop !== null ? `SL ${f(p.stop)}` : "No stop-loss";
  return tps ? `${sl} · TP1 ${f(tps[0])} · TP2 ${f(tps[1])} · TP3 ${f(tps[2])}` : sl;
}

/** The alert for a level reached: the trade stays open. */
export function tpReachedText(
  p: Pick<Position, "side" | "entry" | "stop" | "target" | "tps" | "strategy" | "symbol">,
  n: number,
  price: number,
  decimals = 2,
): string {
  const tps = tpsOf(p)!;
  const f = (v: number) => formatNumber(v, decimals);
  const side = p.side > 0 ? "BUY" : "SELL";
  const left = n < 3 ? ` Next: TP${n + 1} ${f(tps[n])}.` : "";
  return `TP${n} ${f(tps[n - 1])} reached on ${side} ${p.symbol}${p.strategy ? ` (${p.strategy})` : ""}, price ${f(price)}. Entry ${f(p.entry)}.${left} The trade stays open and exits by its own rule.`;
}
