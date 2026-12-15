import { describe, expect, it } from "vitest";
import type { ClosedTrade, Desk, Position } from "@/lib/desk";
import {
  guardChecks,
  DEFAULT_GUARD,
  DEFAULT_GUARD_STATE,
  DEFAULT_SETTINGS,
  entryBlock,
  summarize,
} from "@/lib/account";
import { sequenceState } from "@/lib/sequence";
import { istDayStart } from "@/lib/time";

const now = Date.UTC(2026, 11, 15, 12); // 5:30 PM IST
const day = istDayStart(now);
let n = 0;
const pos = (minutes: number, extra: Partial<Position> = {}): Position => ({
  id: `p${n++}`,
  symbol: "XAUUSD",
  side: 1,
  lots: 0.5,
  entry: 4000,
  stop: 3990,
  target: 4030,
  openedAt: day + minutes * 60_000,
  origin: "bot",
  ...extra,
});
const closed = (minutes: number, pnl: number, extra: Partial<Position> = {}): ClosedTrade => ({
  ...pos(minutes, extra),
  exit: 4000 + pnl / 50,
  pnl,
  closedAt: day + (minutes + 30) * 60_000,
  reason: pnl > 0 ? "target" : "stop",
});
const desk = (c: ClosedTrade[], o: Position[] = []): Desk => ({ open: o, closed: c });

describe("trade sequence rule", () => {
  it("allows the first two trades", () => {
    expect(sequenceState(desk([]), now).allowNew).toBe(true);
    expect(sequenceState(desk([closed(60, 100)]), now).allowNew).toBe(true);
  });

  it("waits for the first two to close before a third", () => {
    const s = sequenceState(desk([closed(60, 100)], [pos(120)]), now);
    expect(s).toMatchObject({ allowNew: false, closeAtProfit: false, closeAll: false });
  });

  it("two wins: no third trade and open trades close at a good profit", () => {
    const s = sequenceState(desk([closed(60, 100), closed(120, 250)]), now);
    expect(s).toMatchObject({ results: ["win", "win"], allowNew: false, closeAtProfit: true, closeAll: false });
  });

  it("two losses: a third trade, then everything closes when it does", () => {
    const two = [closed(60, -100), closed(120, -100)];
    expect(sequenceState(desk(two), now)).toMatchObject({ allowNew: true, closeAll: false });
    expect(sequenceState(desk(two, [pos(200)]), now)).toMatchObject({ allowNew: false, closeAll: false });
    expect(sequenceState(desk([...two, closed(200, 400)]), now)).toMatchObject({ allowNew: false, closeAll: true });
    expect(sequenceState(desk([...two, closed(200, -100)]), now)).toMatchObject({ closeAll: true });
  });

  it("one win and one loss: a third trade is allowed whatever the P&L, then no fourth", () => {
    for (const pair of [
      [100, -300],
      [-300, 100],
    ]) {
      const two = pair.map((p, i) => closed(60 * (i + 1), p));
      expect(sequenceState(desk(two), now)).toMatchObject({ allowNew: true, closeAtProfit: false });
      expect(sequenceState(desk([...two, closed(200, -50)]), now)).toMatchObject({ allowNew: false, closeAll: false });
    }
  });

  it("orders by open time, starts again each IST day, and ignores MT5 and imported trades", () => {
    // Opened second but closed first: still the second trade.
    const a = { ...closed(60, -100), closedAt: day + 300 * 60_000 };
    const b = closed(90, 100);
    expect(sequenceState(desk([a, b]), now).results).toEqual(["loss", "win"]);
    const yesterday = [closed(-600, 100), closed(-500, 100)];
    expect(sequenceState(desk(yesterday), now).allowNew).toBe(true);
    const real = [closed(60, 100, { origin: "mt5" }), closed(120, 100, { origin: "import" })];
    expect(sequenceState(desk(real), now).taken).toBe(0);
  });

  it("blocks entries through the risk guard, and can be switched off", () => {
    const d = desk([closed(60, 100), closed(120, 250)]);
    const sum = summarize(d, DEFAULT_SETTINGS, { XAUUSD: 4000 }, now);
    const fmt = (v: number) => String(v);
    const on = guardChecks(sum, DEFAULT_GUARD, DEFAULT_GUARD_STATE, null, [], now, fmt);
    expect(on.find((c) => c.id === "sequence")?.ok).toBe(false);
    expect(entryBlock(on, DEFAULT_GUARD_STATE)).toMatch(/Trade sequence rule/);
    const off = guardChecks(sum, { ...DEFAULT_GUARD, sequenceRule: false }, DEFAULT_GUARD_STATE, null, [], now, fmt);
    expect(off.some((c) => c.id === "sequence")).toBe(false);
  });
});
