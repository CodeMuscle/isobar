import { beforeEach, describe, expect, it, vi } from "vitest";
import { agentRequestSchema, reviewTrades, tradePath, type AgentClosedTrade, type AgentContext } from "@/lib/agent";

const snapshot = vi.fn();
vi.mock("@/server/hub", () => ({
  hub: () => ({ snapshot, stats: () => ({ running: true, listeners: 2, transports: { XAUUSD: "ws" } }) }),
}));
// Secrets the system tools must never repeat.
vi.stubEnv("TELEGRAM_BOT_TOKEN", "123456:secret-bot-token");
vi.stubEnv("TELEGRAM_CHAT_ID", "987654321");
vi.stubEnv("ISOBAR_PASSPHRASE", "owner secret phrase");

const { runTool, agentRateLimit, resetAgentRateLimit } = await import("@/server/agent");

const H = 3_600_000;
// A Tuesday, 10:00 UTC (15:30 IST, London session).
const T0 = Date.UTC(2026, 11, 15, 10, 0);
const trade = (over: Partial<AgentClosedTrade>): AgentClosedTrade => ({
  symbol: "XAUUSD",
  side: 1,
  lots: 0.5,
  entry: 4000,
  stop: 3990,
  target: 4020,
  openedAt: T0,
  closedAt: T0 + H,
  exit: 4010,
  pnl: 500,
  strategy: "CRT",
  reason: "target",
  ...over,
});

const ctx: AgentContext = {
  account: {
    startBalance: 10000,
    balance: 10000,
    equity: 10000,
    floating: 0,
    bookedToday: 0,
    tradesToday: 0,
    maxTrades: 5,
    consecutiveLosses: 0,
  },
  open: [{ id: "pos-1", symbol: "XAUUSD", side: 1, lots: 0.5, entry: 4000, stop: 3990, target: 4020, openedAt: T0 }],
  closed: [],
  guard: {
    lock: null,
    sequenceRule: false,
    sequence: null,
    checks: [],
    block: null,
    rules: { requireStop: false, minRR: 0, maxRiskPct: 0 },
  },
  priceAlerts: [],
  telegram: false,
};
const gold = (price: number, state = "live") => [
  { id: "XAUUSD", price, reference: price, referenceLabel: "prev close", updatedAt: T0, marketOpen: true, state },
];

describe("trade review", () => {
  it("returns null with no trades", () => {
    expect(reviewTrades([])).toBeNull();
  });

  it("works out win rate, expectancy, profit factor and streaks", () => {
    const r = reviewTrades([
      trade({ pnl: 500, closedAt: T0 + 1 * H }),
      trade({ pnl: -200, closedAt: T0 + 2 * H, reason: "stop" }),
      trade({ pnl: -300, closedAt: T0 + 3 * H, reason: "manual", side: -1, strategy: undefined }),
      trade({ pnl: 400, closedAt: T0 + 4 * H, stop: null }),
    ])!;
    expect(r.trades).toBe(4);
    expect(r.winRate).toBe(50);
    expect(r.net).toBe(400);
    expect(r.avgWin).toBe(450);
    expect(r.avgLoss).toBe(-250);
    expect(r.expectancy).toBe(100);
    expect(r.profitFactor).toBe(1.8);
    expect(r.longestLosingStreak).toBe(2);
    expect(r.withoutStop).toBe(1);
    expect(r.closedEarlyLosses).toBe(1);
    expect(r.bySide.find((g) => g.key === "Short")).toMatchObject({ trades: 1, winRate: 0, net: -300 });
    expect(r.byStrategy.map((g) => g.key)).toContain("No strategy noted");
    expect(r.byWeekday[0].key).toBe("Tuesday");
  });
});

describe("agent request", () => {
  it("accepts a well-formed request and rejects a long history", () => {
    const messages = [{ role: "user" as const, content: "Hi" }];
    expect(agentRequestSchema.safeParse({ messages, context: ctx }).success).toBe(true);
    const many = Array.from({ length: 40 }, () => messages[0]);
    expect(agentRequestSchema.safeParse({ messages: many, context: ctx }).success).toBe(false);
  });
});

describe("agent proposals", () => {
  beforeEach(() => snapshot.mockReset());
  const run = (name: string, args: Record<string, unknown>, c = ctx) => {
    const t = { ctx: c, proposals: [], now: T0 };
    return runTool(name, args, t).then((out) => ({ out, proposals: t.proposals }));
  };

  it("turns a valid trade into a card without placing anything", async () => {
    snapshot.mockReturnValue(gold(4000));
    const { out, proposals } = await run("propose_trade", {
      symbol: "XAUUSD",
      side: "buy",
      stop: 3990,
      target: 4030,
      reason: "Bounce off support",
    });
    expect(out).toMatchObject({ shown: true });
    expect(proposals).toEqual([
      expect.objectContaining({ kind: "trade", side: 1, stop: 3990, target: 4030, price: 4000 }),
    ]);
  });

  it("sends a stop on the wrong side back to the model", async () => {
    snapshot.mockReturnValue(gold(4000));
    const { out, proposals } = await run("propose_trade", {
      symbol: "XAUUSD",
      side: "buy",
      stop: 4010,
      target: 4030,
      reason: "x",
    });
    expect(out).toMatchObject({ error: expect.stringContaining("Stop must be below entry") });
    expect(proposals).toHaveLength(0);
  });

  it("refuses a trade without a live price or while trades are locked", async () => {
    snapshot.mockReturnValue(gold(4000, "stale"));
    expect(
      (await run("propose_trade", { symbol: "XAUUSD", side: "sell", stop: 4010, target: 3980 })).out,
    ).toMatchObject({
      error: expect.stringContaining("no live price"),
    });
    snapshot.mockReturnValue(gold(4000));
    const locked = { ...ctx, guard: { ...ctx.guard, lock: "Daily loss limit" } };
    expect(
      (await run("propose_trade", { symbol: "XAUUSD", side: "sell", stop: 4010, target: 3980 }, locked)).out,
    ).toMatchObject({ error: expect.stringContaining("locked") });
  });

  it("checks trade rules in code and refuses a proposal that breaks them", async () => {
    snapshot.mockReturnValue(gold(4000));
    // Balance 10,000; 0.5 lot × 100 oz = $50 a point. Stop 10 away risks $500 (5%). Target 13 away is 1:1.3.
    const strict = { ...ctx, guard: { ...ctx.guard, rules: { requireStop: true, minRR: 2, maxRiskPct: 2 } } };
    const checked = (
      await run("check_trade_rules", { symbol: "XAUUSD", side: "buy", stop: 3990, target: 4013 }, strict)
    ).out as {
      passesTradeRules: boolean;
      tradeRules: { rule: string; passes: boolean; measured: string; required: string }[];
    };
    expect(checked.passesTradeRules).toBe(false);
    expect(checked.tradeRules).toEqual([
      expect.objectContaining({ rule: "Stop-loss", passes: true }),
      expect.objectContaining({
        rule: "Reward-to-risk",
        passes: false,
        measured: "About 1:1.3",
        required: "At least 1:2",
      }),
      expect.objectContaining({ rule: "Risk per trade", passes: false, measured: expect.stringContaining("$500.00") }),
    ]);
    const { out, proposals } = await run(
      "propose_trade",
      { symbol: "XAUUSD", side: "buy", stop: 3990, target: 4013, reason: "x" },
      strict,
    );
    expect(out).toMatchObject({ error: expect.stringContaining("Reward-to-risk rule failed: About 1:1.3") });
    expect(proposals).toHaveLength(0);
    // With the rules off, the same idea becomes a card.
    expect(
      (await run("propose_trade", { symbol: "XAUUSD", side: "buy", stop: 3990, target: 4013, reason: "x" })).out,
    ).toMatchObject({
      shown: true,
    });
  });

  it("reports system health without any secret, and reads the browser's activity log", async () => {
    snapshot.mockReturnValue(gold(4000));
    const health = (await run("get_system_health", {})).out as {
      feeds: { symbol: string; state: string }[];
      telegram: { configured: boolean };
      ownerPassphrase: string;
    };
    expect(health.feeds).toEqual([expect.objectContaining({ symbol: "XAUUSD", state: "live" })]);
    expect(health.telegram.configured).toBe(true);
    expect(health.ownerPassphrase).toBe("set");
    const text = JSON.stringify(health);
    for (const secret of ["secret-bot-token", "987654321", "owner secret phrase"]) expect(text).not.toContain(secret);

    expect((await run("get_activity_log", {})).out).toMatchObject({ error: expect.stringContaining("system") });
    const t = {
      ctx,
      proposals: [],
      now: T0,
      ops: {
        bot: { status: "stopped" as const, autoTrade: false, log: [] },
        runner: { on: true, log: [{ time: T0, level: "warn" as const, msg: "Entry skipped: news block" }] },
        alerts: [],
        refused: [{ time: T0, symbol: "XAUUSD", note: "Risk lock: daily loss limit" }],
      },
    };
    expect(await runTool("get_activity_log", {}, t)).toMatchObject({
      strategyRunner: {
        on: true,
        recent: [expect.objectContaining({ level: "warn", text: "Entry skipped: news block" })],
      },
      refusedOrders: [expect.objectContaining({ reason: "Risk lock: daily loss limit" })],
    });
  });

  it("only proposes closing a position that is open", async () => {
    expect((await run("propose_close", { position_id: "nope", reason: "x" })).out).toMatchObject({
      error: expect.any(String),
    });
    const { proposals } = await run("propose_close", { position_id: "pos-1", reason: "Target near" });
    expect(proposals).toEqual([expect.objectContaining({ kind: "close", positionId: "pos-1" })]);
  });

  it("rejects an alert that would fire at once", async () => {
    snapshot.mockReturnValue(gold(4000));
    expect((await run("propose_price_alert", { symbol: "XAUUSD", direction: "above", price: 3990 })).out).toMatchObject(
      { error: expect.stringContaining("fire at once") },
    );
    const { proposals } = await run("propose_price_alert", { symbol: "XAUUSD", direction: "below", price: 3950 });
    expect(proposals).toEqual([expect.objectContaining({ kind: "alert", direction: "below", price: 3950 })]);
  });

  it("answers account questions from the browser's snapshot", async () => {
    const { out } = await run("get_trade_review", {}, { ...ctx, closed: [trade({})] });
    expect(out).toMatchObject({ trades: 1, winRate: 100 });
    expect((await run("get_trade_review", {})).out).toMatchObject({ error: expect.any(String) });
  });
});

describe("agent rate limit", () => {
  it("allows 12 a minute", () => {
    resetAgentRateLimit();
    for (let i = 0; i < 12; i++) expect(agentRateLimit(T0 + i)).toBeNull();
    expect(agentRateLimit(T0 + 20)).toMatch(/this minute/);
    expect(agentRateLimit(T0 + 61_000)).toBeNull();
  });
});

describe("trade path", () => {
  const bar = (min: number, high: number, low: number) => ({ time: (T0 + min * 60_000) / 1000, high, low, close: low });
  const T0 = Date.UTC(2026, 11, 17, 6, 0);
  const trade = {
    side: 1 as const,
    lots: 0.5,
    entry: 100,
    stop: 95,
    target: 110,
    openedAt: T0,
    closedAt: T0 + 45 * 60_000,
    exit: 102,
    multiplier: 100,
  };

  it("measures the peak, the drawdown and what was given back, from the bars the trade was open over", () => {
    const candles = [bar(-15, 120, 80), bar(0, 104, 98), bar(15, 108, 101), bar(30, 103, 100), bar(60, 130, 50)];
    const p = tradePath(trade, candles, "15m", 9e5, T0 + 99 * 60_000)!;
    expect(p.bars).toBe(3);
    expect(p.best.price).toBe(108);
    expect(p.worst.price).toBe(98);
    expect(p.peakProfit).toBe(400);
    expect(p.maxAdverse).toBe(-100);
    expect(p.givenBack).toBe(300);
    expect(p.keptOfPeak).toBe(0.25);
    expect(p.resultR).toBe(0.4);
    expect(p.bestR).toBe(1.6);
    expect(p.touchedStop).toBe(false);
    expect(p.touchedTarget).toBe(false);
  });

  it("works for shorts and knows when the stop was touched", () => {
    const short = { ...trade, side: -1 as const, stop: 105, target: 90, exit: 105 };
    const p = tradePath(short, [bar(0, 106, 97), bar(15, 104, 99)], "15m", 9e5, T0)!;
    expect(p.best.price).toBe(97);
    expect(p.peakProfit).toBe(150);
    expect(p.touchedStop).toBe(true);
    expect(p.resultR).toBe(-1);
  });

  it("has nothing to say without bars from the trade's time", () => {
    expect(tradePath(trade, [bar(-120, 1, 1)], "15m", 9e5, T0)).toBeNull();
  });
});
