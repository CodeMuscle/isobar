import { describe, expect, it } from "vitest";
import { summarize, DEFAULT_SETTINGS } from "@/lib/account";
import type { ClosedTrade, Desk, Position } from "@/lib/desk";
import {
  bucketize,
  dayKey,
  firstStartDay,
  istMidnight,
  RUNNER_LAUNCH,
  stillValid,
  monthGrid,
  monthKey,
  strategyDay,
  strategyStats,
  weekKey,
} from "@/lib/runner";
import { sequenceState } from "@/lib/sequence";

const H = 3_600_000;
// Wednesday 16 Dec 2026, 09:00 IST.
const DAY0 = istMidnight(2026, 11, 16);
const NOW = DAY0 + 9 * H;

const pos = (over: Partial<Position>): Position => ({
  id: crypto.randomUUID(),
  symbol: "XAUUSD",
  side: 1,
  lots: 0.5,
  entry: 4000,
  stop: 3990,
  target: 4020,
  openedAt: DAY0 + H,
  strategy: "A",
  origin: "strategy",
  ...over,
});
let tick = 0;
const closed = (pnl: number, over: Partial<ClosedTrade> = {}): ClosedTrade => {
  tick++;
  return { ...pos({}), exit: 4000, pnl, closedAt: DAY0 + H + tick * 60_000, ...over };
};
const desk = (c: ClosedTrade[], open: Position[] = []): Desk => ({ open, closed: c });

describe("the runner's daily rule, per strategy", () => {
  it("is ready with nothing taken", () => {
    expect(strategyDay(desk([]), "A", NOW)).toMatchObject({ status: "ready", taken: 0 });
  });

  it("trades one at a time", () => {
    expect(strategyDay(desk([], [pos({})]), "A", NOW).status).toBe("in-trade");
  });

  it("stops after two wins in a row, with no third trade", () => {
    expect(strategyDay(desk([closed(100), closed(50)]), "A", NOW).status).toBe("done-wins");
  });

  it("keeps going after a win and a loss, then stops at three trades", () => {
    expect(strategyDay(desk([closed(100), closed(-50)]), "A", NOW).status).toBe("ready");
    expect(strategyDay(desk([closed(-50), closed(100), closed(-20)]), "A", NOW).status).toBe("done-max");
    expect(strategyDay(desk([closed(-50), closed(100), closed(20)]), "A", NOW).status).toBe("done-wins");
  });

  it("stops after three losses", () => {
    expect(strategyDay(desk([closed(-1), closed(-1), closed(-1)]), "A", NOW).status).toBe("done-losses");
  });

  it("counts only this strategy, only today, only runner trades", () => {
    const other = [
      closed(100, { strategy: "B" }),
      closed(100, { strategy: "B" }),
      closed(100, { openedAt: DAY0 - 5 * H }),
      closed(100, { openedAt: DAY0 - 4 * H }),
      closed(100, { origin: "desk" }),
      closed(100, { origin: "desk" }),
    ];
    expect(strategyDay(desk(other), "A", NOW)).toMatchObject({ status: "ready", taken: 0 });
    expect(strategyDay(desk(other), "B", NOW).status).toBe("done-wins");
  });

  it("is left out of the account-wide sequence rule", () => {
    expect(sequenceState(desk([closed(100), closed(100)]), NOW).allowNew).toBe(true);
  });
});

describe("P&L from the start day", () => {
  it("counts only trades closed since the start, once it has passed", () => {
    const d = desk([closed(500, { closedAt: DAY0 - H }), closed(-100, { closedAt: DAY0 + 2 * H })]);
    const s = { ...DEFAULT_SETTINGS, pnlFrom: DAY0 };
    expect(summarize(d, s, {}, NOW, undefined).balance).toBe(DEFAULT_SETTINGS.startBalance - 100);
    // Before the start day nothing changes yet.
    expect(summarize(d, s, {}, DAY0 - 30 * 60_000, undefined).balance).toBe(DEFAULT_SETTINGS.startBalance + 400);
  });
});

describe("report calendar", () => {
  it("files trades by IST day, Monday week and month", () => {
    const t = [
      closed(10, { closedAt: istMidnight(2026, 11, 14) + H }), // Mon 14 Dec
      closed(20, { closedAt: istMidnight(2026, 11, 16) + H }), // Wed 16 Dec
      closed(-5, { closedAt: istMidnight(2026, 11, 16) + 22 * H }), // Wed 16 Dec, late IST
      closed(7, { closedAt: istMidnight(2027, 0, 2) + H }), // Sat 2 Jan
    ];
    expect(bucketize(t, dayKey).get(istMidnight(2026, 11, 16))).toMatchObject({ pnl: 15, trades: 2, wins: 1 });
    expect(bucketize(t, weekKey).get(istMidnight(2026, 11, 14))).toMatchObject({ pnl: 25, trades: 3 });
    expect(bucketize(t, monthKey).get(istMidnight(2026, 11, 1))?.pnl).toBe(25);
    expect(bucketize(t, monthKey).get(istMidnight(2027, 0, 1))?.pnl).toBe(7);
  });

  it("lays a month out in Monday-first weeks", () => {
    const g = monthGrid(istMidnight(2026, 11, 1));
    expect(g[0][0]).toBe(istMidnight(2026, 10, 30)); // Mon 30 Nov
    expect(g.at(-1)![6]).toBe(istMidnight(2027, 0, 3)); // Sun 3 Jan
    expect(g).toHaveLength(5);
  });
});

describe("strategy verdicts", () => {
  const series = (name: string, pnls: number[]) => pnls.map((p) => closed(p, { strategy: name }));

  it("waits for ten trades before judging", () => {
    const [s] = strategyStats(series("A", [100, 100, -50]), ["A"]);
    expect(s.verdict).toBe("early");
  });

  it("picks the best, flags one to remove and spots improvement", () => {
    const rows = strategyStats(
      [
        ...series(
          "Good",
          Array.from({ length: 12 }, (_, i) => (i % 3 === 0 ? -50 : 100)),
        ),
        ...series(
          "Bad",
          Array.from({ length: 24 }, (_, i) => (i % 3 === 0 ? 40 : -60)),
        ),
        ...series("Rising", [...Array(6).fill(-80), ...Array(6).fill(30)]),
      ],
      ["Good", "Bad", "Rising", "Unused"],
    );
    const by = Object.fromEntries(rows.map((r) => [r.strategy, r]));
    expect(by.Good.verdict).toBe("best");
    expect(by.Bad.verdict).toBe("remove");
    expect(by.Rising).toMatchObject({ verdict: "improving", trend: "improving" });
    expect(by.Unused.verdict).toBe("none");
    expect(rows[0].strategy).toBe("Good");
  });
});

describe("runner start", () => {
  it("starts on the launch day, or on the day a new device first opens", () => {
    expect(firstStartDay(DAY0 + 20 * H)).toBe(RUNNER_LAUNCH);
    expect(firstStartDay(RUNNER_LAUNCH + 15 * H)).toBe(RUNNER_LAUNCH);
    expect(firstStartDay(RUNNER_LAUNCH + 3 * 24 * H + 2 * H)).toBe(RUNNER_LAUNCH + 3 * 24 * H);
  });

  it("trades a setup on opening only while price sits between stop and target", () => {
    const long = { direction: "long", stop: 100, target: 110 };
    expect(stillValid(long, 105)).toBe(true);
    expect(stillValid(long, 111)).toBe(false);
    expect(stillValid(long, 99)).toBe(false);
    expect(stillValid({ direction: "short", stop: 110, target: 100 }, 105)).toBe(true);
    expect(stillValid(long, null)).toBe(false);
  });
});
