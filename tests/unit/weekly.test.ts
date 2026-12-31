import { describe, expect, it } from "vitest";
import type { ClosedTrade } from "@/lib/desk";
import type { ReviewReport } from "@/lib/review";
import { istWeekStart, summaryDue, weeklySummary } from "@/lib/weekly";

// Monday 5 Jan 2026, 00:00 IST.
const MON = Date.UTC(2026, 0, 4, 18, 30);
const H = 3_600_000;
// Sunday 11 Jan 2026, 18:00 IST.
const SUN_6PM = MON + 6 * 24 * H + 18 * H;

// 0.5 lot with a $10 stop: 1R is $500.
const trade = (id: string, r: number, closedAt: number, o: Partial<ClosedTrade> = {}): ClosedTrade => ({
  id,
  symbol: "XAUUSD",
  side: 1,
  lots: 0.5,
  entry: 4000,
  stop: 3990,
  target: 4020,
  openedAt: closedAt - H,
  exit: 4000 + r * 10,
  pnl: r * 500,
  closedAt,
  strategy: "Daily breakout swing",
  origin: "strategy",
  ...o,
});

describe("weekly summary", () => {
  it("finds Monday 00:00 IST for any time in the week", () => {
    expect(istWeekStart(MON)).toBe(MON);
    expect(istWeekStart(MON + 3 * 24 * H)).toBe(MON);
    expect(istWeekStart(SUN_6PM + 5 * H)).toBe(MON); // Sunday 23:00 IST
    expect(istWeekStart(MON - 1)).toBe(MON - 7 * 24 * H); // Sunday 23:59 IST belongs to the week before
  });

  it("is due on Sunday from 6 PM IST, once per week", () => {
    expect(summaryDue(SUN_6PM - 60_000, 0)).toBeNull();
    expect(summaryDue(SUN_6PM, 0)).toBe(MON);
    expect(summaryDue(SUN_6PM + 2 * H, MON)).toBeNull();
    expect(summaryDue(MON + 2 * 24 * H + 20 * H, 0)).toBeNull(); // a Wednesday evening
  });

  it("adds up the bot's week by strategy, counts a trade in parts once, and gives the balance change", () => {
    const closed = [
      trade("srv-a", 2, MON + 24 * H),
      trade("srv-b~half", 1, MON + 30 * H),
      trade("srv-b", 0.5, MON + 50 * H),
      trade("t-c", -1, MON + 60 * H, { strategy: "Runner: Turtle 55/20 breakout" }),
      trade("m-d", 4, MON + 70 * H, { origin: "manual", strategy: undefined }),
      trade("srv-old", 3, MON - 24 * H),
    ];
    const f = Object.fromEntries(weeklySummary(closed, 52_000, MON, null));
    expect(f.Week).toBe("Mon 5 Jan – Sun 11 Jan (IST)");
    expect(f["Bot trades"]).toBe("3 closed, 2 won · +$1,250 · +2.5R");
    expect(f["Daily breakout swing"]).toBe("2 trades, 2 won · +$1,750 · +3.5R");
    expect(f["Turtle 55/20 breakout"]).toBe("1 trade, 0 won · −$500 · −1.0R");
    // The manual trade counts in the balance's change but not as a bot trade.
    expect(f.Balance).toBe("$52,000 (+$3,250, +6.67% this week, all closed trades)");
    expect(f["Against the backtest"]).toMatch(/No review on 3\+ years/);
  });

  it("says so in a week without bot trades, and keeps to Telegram's 12 lines", () => {
    expect(Object.fromEntries(weeklySummary([], 50_000, MON, undefined))).toMatchObject({
      "Bot trades": "None closed this week",
      "Against the backtest": "Couldn't read the strategy review this time",
    });
    const many = Array.from({ length: 12 }, (_, i) => trade(`srv-${i}`, 1, MON + H * (i + 1), { strategy: `S${i}` }));
    const lines = weeklySummary(many, 50_000, MON, null);
    expect(lines.length).toBeLessThanOrEqual(12);
    expect(Object.fromEntries(lines).Others).toBe("5 more strategies");
  });

  it("names strategies behind their backtest from a trusted review", () => {
    const review: Pick<ReviewReport, "strategies" | "dataFrom" | "dataTo"> = {
      dataFrom: Date.UTC(2009, 0, 1),
      dataTo: Date.UTC(2026, 0, 1),
      strategies: [
        {
          name: "Daily breakout swing",
          group: "Desk plan",
          traded: true,
          from: 0,
          to: 1,
          trades: 229,
          winRate: 44,
          profitFactor: 1.64,
          avgR: 0.22,
          totalR: 50,
          maxDrawdownPct: 2,
          returnPct: 25,
          profitableYears: 15,
          years: 18,
          recentR: 19,
          recentTrades: 36,
          last12R: 8,
          byYear: [],
          verdict: "keep",
          reasons: [],
        },
      ],
    };
    const losing = Array.from({ length: 24 }, (_, i) => trade(`srv-${i}`, i % 2 ? -2 : 0.5, MON - (i + 1) * 24 * H));
    expect(Object.fromEntries(weeklySummary(losing, 40_000, MON, review))["Against the backtest"]).toBe(
      "Behind their backtest: Daily breakout swing",
    );
    expect(Object.fromEntries(weeklySummary([], 40_000, MON, review))["Against the backtest"]).toBe(
      "No strategy is clearly behind its backtest",
    );
  });
});
