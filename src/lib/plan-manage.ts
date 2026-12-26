import type { Position } from "./desk";

const OZ_PER_LOT = 100;

export type ManageExit = { price: number; at: number; reason: "stop" | "target" | "time" };
export interface ManageResult {
  /** The position after this step (lots, stop, target and manage may change). */
  next: Position;
  /** Set when half the position closed at the partial level on this step. */
  partial: { price: number; lots: number; pnl: number } | null;
  /** Set when the rest of the position closed on this step. */
  exit: ManageExit | null;
  /** True when the stop moved. */
  moved: boolean;
}

const better = (side: 1 | -1, a: number, b: number) => (side > 0 ? Math.max(a, b) : Math.min(a, b));

/**
 * One step of a managed trade on a price range: a closed bar (open, high, low) or a single tick (all equal).
 * The order inside a bar is unknown, so it reads it cautiously: the time exit first, then the stop as it stood
 * at the bar's start, then the partial and the target; the trail moves only after that, for the next step.
 */
export function managePlan(
  p: Position,
  bar: { open: number; high: number; low: number; close: number },
  /** Epoch ms the step happens at (a bar's close, or the tick's time). */
  at: number,
): ManageResult {
  const m = p.manage;
  if (!m) return { next: p, partial: null, exit: null, moved: false };
  const side = p.side;
  let next: Position = { ...p, manage: { ...m } };
  const mm = next.manage!;
  let partial: ManageResult["partial"] = null;

  if (m.exitBy !== null && at >= m.exitBy) {
    return { next, partial: null, exit: { price: bar.open, at: m.exitBy, reason: "time" }, moved: false };
  }
  if (p.stop !== null && (side > 0 ? bar.low <= p.stop : bar.high >= p.stop)) {
    const gapped = side > 0 ? bar.open < p.stop : bar.open > p.stop;
    return { next, partial: null, exit: { price: gapped ? bar.open : p.stop, at, reason: "stop" }, moved: false };
  }
  // Half off at the partial level; the rest goes on with the stop at entry or better, and no target.
  if (m.partialAt !== null && !m.partialDone && (side > 0 ? bar.high >= m.partialAt : bar.low <= m.partialAt)) {
    const half = Math.floor((m.lots0 / 2) * 100) / 100;
    const gapped = side > 0 ? bar.open > m.partialAt : bar.open < m.partialAt;
    const price = gapped ? bar.open : m.partialAt;
    if (half >= 0.01 && p.lots - half >= 0.01) {
      const pnl = (price - p.entry) * side * half * OZ_PER_LOT;
      partial = { price, lots: half, pnl };
      mm.banked += pnl;
      next = { ...next, lots: Math.round((p.lots - half) * 100) / 100 };
    }
    mm.partialDone = true;
    next.target = null;
    next.stop = next.stop === null ? p.entry : better(side, next.stop, p.entry);
  }
  if (next.target !== null && (side > 0 ? bar.high >= next.target : bar.low <= next.target)) {
    const gapped = side > 0 ? bar.open > next.target : bar.open < next.target;
    return { next, partial, exit: { price: gapped ? bar.open : next.target, at, reason: "target" }, moved: false };
  }
  mm.best = better(side, mm.best, side > 0 ? bar.high : bar.low);
  let moved = partial !== null;
  if (mm.trail !== null && (mm.trailFromStart || mm.partialDone)) {
    const trailStop = Math.round((mm.best - side * mm.trail) * 100) / 100;
    const cur = next.stop;
    const want = cur === null ? trailStop : better(side, cur, trailStop);
    if (want !== cur) {
      next.stop = want;
      moved = true;
    }
  }
  return { next, partial, exit: null, moved };
}

/**
 * The Turtle's exit: the stop moves to the exit channel (the last 20 closed days' low for a long, high for a
 * short) when that is tighter than where it stands. Returns the new stop, or null when it stays.
 */
export function channelStop(p: Position, level: number | null): number | null {
  if (!p.manage?.channel || level === null) return null;
  const want = p.stop === null ? level : better(p.side, p.stop, level);
  return want !== p.stop ? want : null;
}

/** Closed P&L of a managed trade: the rest at `exit` plus what the partial already took. */
export const managedPnl = (p: Position, exit: number) =>
  (exit - p.entry) * p.side * p.lots * OZ_PER_LOT + (p.manage?.banked ?? 0);
