import { describe, expect, it } from "vitest";
import type { Position } from "@/lib/desk";
import { mergeDesk } from "@/lib/sync";
import { halfLots, moveText, rUnit, tradeLines, tradeView } from "@/lib/trade-view";

const long: Position = {
  id: "t1",
  symbol: "XAUUSD",
  side: 1,
  lots: 0.5,
  entry: 4000,
  stop: 3990,
  target: 4030,
  openedAt: 0,
  strategy: "Turtle 55/20 breakout",
};

describe("trade view", () => {
  it("gives the live result in dollars and R, the planned R:R and the risk left", () => {
    const v = tradeView(long, 4005);
    // 0.5 lot of gold is 50 oz: $5 a lot-dollar move × 50.
    expect(v.pnl).toBeCloseTo(250);
    expect(v.r).toBeCloseTo(0.5);
    expect(v.rr).toBeCloseTo(3);
    expect(v.risk).toBeCloseTo(500);
    expect(v.toStop).toBeCloseTo(15);
    expect(v.toTarget).toBeCloseTo(25);
    expect(tradeView(long, null).pnl).toBeNull();
  });

  it("keeps one R once the stop is at break-even, from a plan's saved R", () => {
    expect(rUnit({ ...long, stop: 4000 })).toBeNull();
    expect(rUnit({ ...long, stop: 4000, manage: { r: 10 } as Position["manage"] })).toBe(10);
    expect(tradeView({ ...long, stop: 4002 }, 4010).risk).toBe(0);
  });

  it("draws entry, stop and target for every trade, and the TPs for the picked one", () => {
    expect(tradeLines(long, false).map((l) => l.kind)).toEqual(["entry", "stop", "target"]);
    const full = tradeLines(long, true);
    // TP1 4010 and TP2 4020; TP3 is the target itself, so not drawn twice.
    expect(full.filter((l) => l.kind === "tp").map((l) => l.price)).toEqual([4010, 4020]);
    expect(full[0].title).toBe("BUY 0.50 · Turtle 55/20 breakout");
  });

  it("halves a size to the lot step, or says it can't", () => {
    expect(halfLots(0.5)).toBe(0.25);
    expect(halfLots(0.05)).toBe(0.02);
    expect(halfLots(0.01)).toBeNull();
  });

  it("says what a moved stop means", () => {
    expect(moveText(long, "stop", 3995)).toBe("SL 3,995.00 · −$250.00 if hit (−0.50R)");
  });
});

describe("merging trades between copies", () => {
  it("keeps the newer hand edit, whichever copy holds it", () => {
    const a = { open: [{ ...long, stop: 3995, editedAt: 20 }], closed: [] };
    const b = { open: [{ ...long, tpHit: 1, editedAt: 10 }], closed: [] };
    expect(mergeDesk(a, b, new Set(), true, 100).open[0].stop).toBe(3995);
    expect(mergeDesk(b, a, new Set(), true, 100).open[0].stop).toBe(3995);
    // Equal edits: the preferred copy (the server's) wins, with its TP progress.
    const c = { open: [{ ...long, tpHit: 2, editedAt: 20 }], closed: [] };
    expect(mergeDesk(a, c, new Set(), true, 100).open[0].tpHit).toBe(2);
  });
});
