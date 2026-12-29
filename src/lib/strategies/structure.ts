import type { Candle } from "../types";

export interface Swing {
  i: number;
  time: number;
  price: number;
  kind: "high" | "low";
}

/**
 * Fractal swing points: a high (low) with `n` lower highs (higher lows) on each side.
 * The last `n` bars can't be confirmed yet, so they never appear.
 */
export function swings(c: Candle[], n = 2): Swing[] {
  const out: Swing[] = [];
  for (let i = n; i < c.length - n; i++) {
    let hi = true;
    let lo = true;
    for (let j = i - n; j <= i + n; j++) {
      if (j === i) continue;
      // Strict on the left, inclusive on the right, so a flat top marks its first bar only.
      if (j < i ? c[j].high >= c[i].high : c[j].high > c[i].high) hi = false;
      if (j < i ? c[j].low <= c[i].low : c[j].low < c[i].low) lo = false;
    }
    if (hi) out.push({ i, time: c[i].time, price: c[i].high, kind: "high" });
    if (lo) out.push({ i, time: c[i].time, price: c[i].low, kind: "low" });
  }
  return out;
}

export interface StructureEvent {
  i: number;
  time: number;
  kind: "BOS" | "CHoCH";
  dir: "up" | "down";
  /** The swing level that was broken. */
  level: number;
  /** Index of the swing that was broken. */
  swingIndex: number;
}

/**
 * Break of structure and change of character, on closes. A close beyond the latest confirmed
 * swing high (low) is a BOS in the trend's direction, or a CHoCH when it flips the trend.
 */
export function structure(c: Candle[], sw: Swing[], n = 2) {
  const events: StructureEvent[] = [];
  let trend: "up" | "down" | "range" = "range";
  let lastHigh: Swing | null = null;
  let lastLow: Swing | null = null;
  let brokenHigh = -1;
  let brokenLow = -1;
  let k = 0;
  const ordered = [...sw].sort((a, b) => a.i - b.i);
  for (let i = 0; i < c.length; i++) {
    // A swing at index s is only known once bar s + n has closed.
    while (k < ordered.length && ordered[k].i + n <= i) {
      const s = ordered[k++];
      if (s.kind === "high") lastHigh = s;
      else lastLow = s;
    }
    if (lastHigh && lastHigh.i !== brokenHigh && c[i].close > lastHigh.price) {
      events.push({
        i,
        time: c[i].time,
        kind: trend === "down" ? "CHoCH" : "BOS",
        dir: "up",
        level: lastHigh.price,
        swingIndex: lastHigh.i,
      });
      brokenHigh = lastHigh.i;
      trend = "up";
    }
    if (lastLow && lastLow.i !== brokenLow && c[i].close < lastLow.price) {
      events.push({
        i,
        time: c[i].time,
        kind: trend === "up" ? "CHoCH" : "BOS",
        dir: "down",
        level: lastLow.price,
        swingIndex: lastLow.i,
      });
      brokenLow = lastLow.i;
      trend = "down";
    }
  }
  return { events, trend };
}

export interface Fvg {
  dir: "up" | "down";
  /** Index of the middle (displacement) candle. */
  i: number;
  time: number;
  top: number;
  bottom: number;
  /** Consequent encroachment: the gap's midpoint. */
  ce: number;
  /** open: untouched; tapped: price entered it; filled: traded through it; inverted: closed through it (IFVG). */
  state: "open" | "tapped" | "filled" | "inverted";
  /** For an inverted gap: the index of the candle that closed through it. */
  invertedAt?: number;
}

/** Three-candle fair value gaps, with what price has done to each since. */
export function fvgs(c: Candle[], minSize = 0): Fvg[] {
  const out: Fvg[] = [];
  for (let i = 2; i < c.length; i++) {
    const a = c[i - 2];
    const b = c[i];
    let gap: Omit<Fvg, "state" | "ce"> | null = null;
    if (a.high < b.low && b.low - a.high > minSize)
      gap = { dir: "up", i: i - 1, time: c[i - 1].time, top: b.low, bottom: a.high };
    else if (a.low > b.high && a.low - b.high > minSize)
      gap = { dir: "down", i: i - 1, time: c[i - 1].time, top: a.low, bottom: b.high };
    if (!gap) continue;
    let state: Fvg["state"] = "open";
    let invertedAt: number | undefined;
    for (let j = i + 1; j < c.length; j++) {
      const k = c[j];
      if (gap.dir === "up") {
        if (k.close < gap.bottom) {
          state = "inverted";
          invertedAt = j;
          break;
        }
        if (k.low <= gap.bottom) state = "filled";
        else if (k.low <= gap.top && state === "open") state = "tapped";
      } else {
        if (k.close > gap.top) {
          state = "inverted";
          invertedAt = j;
          break;
        }
        if (k.high >= gap.top) state = "filled";
        else if (k.high >= gap.bottom && state === "open") state = "tapped";
      }
    }
    out.push({ ...gap, ce: (gap.top + gap.bottom) / 2, state, ...(invertedAt !== undefined ? { invertedAt } : {}) });
  }
  return out;
}

export interface Sweep {
  i: number;
  time: number;
  /** "up": sell-side liquidity taken below a low, then closed back above (bullish). */
  dir: "up" | "down";
  level: number;
  extreme: number;
}

/**
 * Liquidity sweeps: a wick through a confirmed swing that closes back on the near side
 * (a stop raid). Each swing can be swept once.
 */
export function sweeps(c: Candle[], sw: Swing[], n = 2, lookback = 60): Sweep[] {
  const out: Sweep[] = [];
  const used = new Set<number>();
  for (let i = 0; i < c.length; i++) {
    for (const s of sw) {
      if (s.i + n > i - 1 || i - s.i > lookback || used.has(s.i)) continue;
      if (s.kind === "high" && c[i].high > s.price) {
        used.add(s.i);
        if (c[i].close < s.price) out.push({ i, time: c[i].time, dir: "down", level: s.price, extreme: c[i].high });
      } else if (s.kind === "low" && c[i].low < s.price) {
        used.add(s.i);
        if (c[i].close > s.price) out.push({ i, time: c[i].time, dir: "up", level: s.price, extreme: c[i].low });
      }
    }
  }
  return out;
}

/** Equal highs or lows still standing: resting liquidity that price tends to run. */
export function equalLevels(c: Candle[], sw: Swing[], tolerance: number) {
  const out: { kind: "high" | "low"; price: number; touches: number }[] = [];
  for (const kind of ["high", "low"] as const) {
    const pts = sw.filter((s) => s.kind === kind);
    for (let a = 0; a < pts.length; a++) {
      for (let b = a + 1; b < pts.length; b++) {
        if (Math.abs(pts[a].price - pts[b].price) > tolerance) continue;
        const level = kind === "high" ? Math.max(pts[a].price, pts[b].price) : Math.min(pts[a].price, pts[b].price);
        const taken = c
          .slice(pts[b].i + 1)
          .some((k) => (kind === "high" ? k.high > level + tolerance : k.low < level - tolerance));
        if (!taken && !out.some((o) => o.kind === kind && Math.abs(o.price - level) <= tolerance))
          out.push({ kind, price: level, touches: 2 });
      }
    }
  }
  return out;
}

export interface OrderBlock {
  dir: "up" | "down";
  i: number;
  time: number;
  top: number;
  bottom: number;
  mitigated: boolean;
  /** Index of the candle that broke structure. */
  brokeAt: number;
  /** Index of the first candle after the break to come back into the block (its retest). */
  tappedAt?: number;
}

/**
 * Order blocks: the last opposite-colour candle before the move that broke structure.
 * Invalidated once price closes beyond its far side.
 */
export function orderBlocks(c: Candle[], events: StructureEvent[]): OrderBlock[] {
  const out: OrderBlock[] = [];
  for (const e of events) {
    let j = e.i - 1;
    const stop = Math.max(0, e.swingIndex - 10);
    while (j >= stop && (e.dir === "up" ? c[j].close >= c[j].open : c[j].close <= c[j].open)) j--;
    if (j < stop) continue;
    const ob = { dir: e.dir, i: j, time: c[j].time, top: c[j].high, bottom: c[j].low };
    let invalid = false;
    let tappedAt: number | undefined;
    for (let k = e.i + 1; k < c.length; k++) {
      if (e.dir === "up" ? c[k].close < ob.bottom : c[k].close > ob.top) {
        invalid = true;
        break;
      }
      if (tappedAt === undefined && (e.dir === "up" ? c[k].low <= ob.top : c[k].high >= ob.bottom)) tappedAt = k;
    }
    if (!invalid)
      out.push({
        ...ob,
        mitigated: tappedAt !== undefined,
        brokeAt: e.i,
        ...(tappedAt !== undefined ? { tappedAt } : {}),
      });
  }
  return out;
}
