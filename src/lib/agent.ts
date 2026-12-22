import { z } from "zod";
import { sessionsAt } from "./account";
import { istFields } from "./time";

/** Shared between the browser and the server: what the agent is sent, and what it sends back. */

export const AGENT_SYMBOLS = ["XAUUSD", "BTCUSD", "WTOIL", "USTEC"] as const;
export type AgentSymbol = (typeof AGENT_SYMBOLS)[number];

export const AGENT_MAX_MESSAGES = 24;
export const AGENT_MAX_CHARS = 2000;

export const agentMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(8000),
});
export type AgentMessage = z.infer<typeof agentMessageSchema>;

const side = z.union([z.literal(1), z.literal(-1)]);
const openPosition = z.object({
  id: z.string().max(64),
  symbol: z.enum(AGENT_SYMBOLS),
  side,
  lots: z.number(),
  entry: z.number(),
  stop: z.number().nullable(),
  target: z.number().nullable(),
  openedAt: z.number(),
  strategy: z.string().max(80).optional(),
});
const closedTrade = openPosition.omit({ id: true }).extend({
  exit: z.number(),
  pnl: z.number(),
  closedAt: z.number(),
  reason: z.string().max(20).optional(),
});
export type AgentClosedTrade = z.infer<typeof closedTrade>;

/** A compact picture of this browser's paper account. The server keeps none of it. */
export const agentContextSchema = z.object({
  account: z.object({
    startBalance: z.number(),
    balance: z.number(),
    equity: z.number(),
    floating: z.number(),
    bookedToday: z.number(),
    tradesToday: z.number().int(),
    maxTrades: z.number().int(),
    consecutiveLosses: z.number().int(),
  }),
  open: z.array(openPosition).max(30),
  closed: z.array(closedTrade).max(200),
  guard: z.object({
    lock: z.string().max(200).nullable(),
    sequenceRule: z.boolean(),
    sequence: z.string().max(300).nullable(),
    /** The risk guard's limits as the browser computed them (deterministic). */
    checks: z
      .array(
        z.object({
          label: z.string().max(80),
          ok: z.boolean(),
          value: z.string().max(160),
          detail: z.string().max(200),
        }),
      )
      .max(20)
      .default([]),
    /** Why automated entries are blocked right now, or null. */
    block: z.string().max(300).nullable().default(null),
    /** Per-trade rules every order must pass. */
    rules: z
      .object({ requireStop: z.boolean(), minRR: z.number().min(0).max(10), maxRiskPct: z.number().min(0).max(10) })
      .default({ requireStop: false, minRR: 0, maxRiskPct: 0 }),
  }),
  priceAlerts: z
    .array(
      z.object({
        symbol: z.enum(AGENT_SYMBOLS),
        direction: z.enum(["above", "below"]),
        price: z.number(),
        note: z.string().max(120).optional(),
      }),
    )
    .max(50),
  telegram: z.boolean(),
});
export type AgentContext = z.infer<typeof agentContextSchema>;

export const AI_PROVIDERS = ["claude", "gemini", "groq"] as const;
export type AgentProvider = (typeof AI_PROVIDERS)[number];

/** One recorded thing that happened to a trade, with when it happened. */
export const tradeEventSchema = z.object({ time: z.number(), text: z.string().max(300) });
export type TradeEvent = z.infer<typeof tradeEventSchema>;

/**
 * The one trade a conversation is about. Everything here is recorded in the browser's paper desk;
 * the server adds the price path from its own candles.
 */
export const tradeFocusSchema = z.object({
  kind: z.literal("trade"),
  trade: openPosition.extend({
    status: z.enum(["open", "closed"]),
    tf: z.string().max(10).optional(),
    origin: z.string().max(20).optional(),
    note: z.string().max(300).optional(),
    exit: z.number().optional(),
    pnl: z.number().optional(),
    closedAt: z.number().optional(),
    reason: z.string().max(20).optional(),
    /** Dollars per 1.0 price move per lot, so the server can turn points into money. */
    multiplier: z.number().positive(),
  }),
  events: z.array(tradeEventSchema).max(40),
});
export type TradeFocus = z.infer<typeof tradeFocusSchema>;

const logLine = z.object({
  time: z.number(),
  level: z.enum(["info", "warn", "error"]),
  msg: z.string().max(300),
});

/**
 * What the browser recorded about the bot, the strategy runner, alerts and refused orders.
 * Sent only for a system conversation; all of it is already in this browser.
 */
export const opsContextSchema = z.object({
  bot: z.object({
    status: z.enum(["running", "paused", "stopped"]),
    autoTrade: z.boolean(),
    log: z.array(logLine).max(40),
  }),
  runner: z.object({ on: z.boolean(), log: z.array(logLine).max(40) }),
  alerts: z
    .array(
      z.object({
        time: z.number(),
        type: z.string().max(30),
        message: z.string().max(300),
        telegram: z.enum(["sent", "failed"]).optional(),
      }),
    )
    .max(40),
  refused: z.array(z.object({ time: z.number(), symbol: z.string().max(10), note: z.string().max(300) })).max(20),
});
export type OpsContext = z.infer<typeof opsContextSchema>;

export const agentRequestSchema = z.object({
  messages: z.array(agentMessageSchema).min(1).max(AGENT_MAX_MESSAGES),
  context: agentContextSchema,
  /** Set for a conversation about one trade. */
  focus: tradeFocusSchema.optional(),
  /** The provider to try first. The others are tried after it, and the reply says so. */
  provider: z.enum(AI_PROVIDERS).optional(),
  /** "system" for a conversation about the app's health and the bot's activity. */
  scope: z.enum(["system"]).optional(),
  ops: opsContextSchema.optional(),
  /** Ask for newline-delimited JSON progress events instead of one reply. */
  stream: z.boolean().optional(),
});
export type AgentRequest = z.infer<typeof agentRequestSchema>;

/** Actions the agent may only suggest. Nothing happens until the owner confirms in the browser. */
export const proposalSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("trade"),
    id: z.string(),
    symbol: z.enum(AGENT_SYMBOLS),
    side,
    stop: z.number().positive(),
    target: z.number().positive(),
    /** The price when the agent proposed it; the fill uses the live price at confirmation. */
    price: z.number().positive(),
    strategy: z.string().max(80).optional(),
    reason: z.string().max(400),
  }),
  z.object({
    kind: z.literal("close"),
    id: z.string(),
    positionId: z.string(),
    symbol: z.enum(AGENT_SYMBOLS),
    reason: z.string().max(400),
  }),
  z.object({
    kind: z.literal("alert"),
    id: z.string(),
    symbol: z.enum(AGENT_SYMBOLS),
    direction: z.enum(["above", "below"]),
    price: z.number().positive(),
    note: z.string().max(120).optional(),
  }),
]);
export type Proposal = z.infer<typeof proposalSchema>;

export interface AgentReply {
  reply: string;
  proposals: Proposal[];
  /** Names of the tools the agent used, in order, for the chips under the reply. */
  tools: string[];
  provider: AgentProvider;
  model: string;
  /** Providers tried before this one that failed, with a short reason each. */
  fallbackFrom?: { provider: AgentProvider; error: string }[];
}

/** Plain-English names for the tool chips. */
export const TOOL_LABELS: Record<string, string> = {
  get_market_snapshot: "Live prices",
  get_gold_analysis: "Gold analysis",
  get_key_levels: "Key levels",
  get_calendar: "Calendar",
  get_news: "News",
  get_signals: "Signals",
  get_paper_account: "Paper account",
  get_trade_review: "Trade review",
  propose_trade: "Trade card",
  propose_close: "Close card",
  propose_price_alert: "Alert card",
  get_trade_detail: "This trade",
  get_trade_path: "Price path",
  get_similar_trades: "Similar trades",
  check_trade_rules: "Trade rules",
  get_system_health: "System health",
  get_activity_log: "Activity log",
};

/** One line of a streamed reply: progress while the agent works, then the reply or an error. */
export type AgentStreamEvent =
  | { type: "provider"; provider: AgentProvider }
  | { type: "tool"; tool: string }
  /** The next words of the reply, as the model writes them. */
  | { type: "text"; text: string }
  /** Drop the words streamed so far (they led to a tool call, or the provider failed part-way). */
  | { type: "reset" }
  | { type: "done"; reply: AgentReply }
  | { type: "error"; error: string; status: number };

// ---------- one trade ----------

export interface TradePath {
  bars: number;
  tf: string;
  /** Best price in the trade's favour while it was open, and when. */
  best: { price: number; time: number };
  /** Worst price against it, and when. */
  worst: { price: number; time: number };
  /** Most the trade was worth, in money, at its best. */
  peakProfit: number;
  /** Deepest it went against, in money (zero or less). */
  maxAdverse: number;
  /** For a closed trade: how much of the peak was given back before it closed. */
  givenBack: number | null;
  /** Share of the peak profit that was kept, 0–1, when the peak was positive. */
  keptOfPeak: number | null;
  /** Whether the stop or target was touched by price, judged from the bars (not ticks). */
  touchedStop: boolean;
  touchedTarget: boolean;
  /** R multiple of the result, or of the best point, when there was a stop. */
  resultR: number | null;
  bestR: number | null;
}

/**
 * How a trade travelled, from the bars it was open over. Bars are candles, so intrabar order is
 * unknown: the best and worst are the highs and lows, not ticks.
 */
export function tradePath(
  t: Pick<
    TradeFocus["trade"],
    "side" | "lots" | "entry" | "stop" | "target" | "openedAt" | "closedAt" | "exit" | "multiplier"
  >,
  candles: { time: number; high: number; low: number; close: number }[],
  tf: string,
  tfMs: number,
  now: number,
): TradePath | null {
  const end = t.closedAt ?? now;
  // A bar counts if any part of it overlaps the time the trade was open.
  const inside = candles.filter((c) => c.time * 1000 + tfMs > t.openedAt && c.time * 1000 <= end);
  if (!inside.length) return null;
  let best = { price: t.entry, time: t.openedAt };
  let worst = { price: t.entry, time: t.openedAt };
  for (const c of inside) {
    const fav = t.side > 0 ? c.high : c.low;
    const adv = t.side > 0 ? c.low : c.high;
    if ((fav - best.price) * t.side > 0) best = { price: fav, time: c.time * 1000 };
    if ((adv - worst.price) * t.side < 0) worst = { price: adv, time: c.time * 1000 };
  }
  const money = (price: number) => (price - t.entry) * t.side * t.lots * t.multiplier;
  const peakProfit = round(Math.max(0, money(best.price)));
  const maxAdverse = round(Math.min(0, money(worst.price)));
  const result = t.exit !== undefined ? money(t.exit) : null;
  const risk = t.stop !== null ? Math.abs(t.entry - t.stop) : 0;
  // dir 1 looks for the target side of entry, -1 for the stop side.
  const touched = (level: number | null, dir: 1 | -1) =>
    level !== null && inside.some((c) => (dir * t.side > 0 ? c.high >= level : c.low <= level));
  return {
    bars: inside.length,
    tf,
    best,
    worst,
    peakProfit,
    maxAdverse,
    givenBack: result !== null ? round(Math.max(0, peakProfit - result)) : null,
    keptOfPeak: result !== null && peakProfit > 0 ? round(Math.max(0, result) / peakProfit, 3) : null,
    touchedStop: touched(t.stop, -1),
    touchedTarget: touched(t.target, 1),
    resultR: risk > 0 && t.exit !== undefined ? round(((t.exit - t.entry) * t.side) / risk) : null,
    bestR: risk > 0 ? round(((best.price - t.entry) * t.side) / risk) : null,
  };
}

// ---------- trade review ----------

export interface ReviewGroup {
  key: string;
  trades: number;
  winRate: number;
  net: number;
}

export interface TradeReview {
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  net: number;
  avgWin: number;
  avgLoss: number;
  /** Average P&L per trade. */
  expectancy: number;
  /** Gross wins over gross losses; null with no losses. */
  profitFactor: number | null;
  longestLosingStreak: number;
  withoutStop: number;
  /** Losing trades closed by hand while their stop was still in place. */
  closedEarlyLosses: number;
  avgHoldMinutes: number;
  bySide: ReviewGroup[];
  byStrategy: ReviewGroup[];
  bySession: ReviewGroup[];
  byWeekday: ReviewGroup[];
  bySymbol: ReviewGroup[];
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const SESSION_NAMES = { asian: "Asian", london: "London", newyork: "New York", overlap: "London–New York overlap" };
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function groups(trades: AgentClosedTrade[], keyOf: (t: AgentClosedTrade) => string[]): ReviewGroup[] {
  const m = new Map<string, AgentClosedTrade[]>();
  for (const t of trades)
    for (const k of keyOf(t)) {
      const list = m.get(k) ?? [];
      list.push(t);
      m.set(k, list);
    }
  return [...m.entries()]
    .map(([key, list]) => ({
      key,
      trades: list.length,
      winRate: round((list.filter((t) => t.pnl > 0).length / list.length) * 100, 0),
      net: round(list.reduce((a, t) => a + t.pnl, 0)),
    }))
    .sort((a, b) => b.trades - a.trades || b.net - a.net);
}

/** Statistics over closed paper trades, for the agent's coaching. Pure, so it is tested directly. */
export function reviewTrades(closed: AgentClosedTrade[]): TradeReview | null {
  if (!closed.length) return null;
  const sorted = [...closed].sort((a, b) => a.closedAt - b.closedAt);
  const wins = sorted.filter((t) => t.pnl > 0);
  const losses = sorted.filter((t) => t.pnl <= 0);
  const grossWin = wins.reduce((a, t) => a + t.pnl, 0);
  const grossLoss = -losses.reduce((a, t) => a + t.pnl, 0);
  let streak = 0;
  let longest = 0;
  for (const t of sorted) {
    streak = t.pnl <= 0 ? streak + 1 : 0;
    longest = Math.max(longest, streak);
  }
  return {
    trades: sorted.length,
    wins: wins.length,
    losses: losses.length,
    winRate: round((wins.length / sorted.length) * 100, 0),
    net: round(grossWin - grossLoss),
    avgWin: wins.length ? round(grossWin / wins.length) : 0,
    avgLoss: losses.length ? round(-grossLoss / losses.length) : 0,
    expectancy: round((grossWin - grossLoss) / sorted.length),
    profitFactor: grossLoss > 0 ? round(grossWin / grossLoss) : null,
    longestLosingStreak: longest,
    withoutStop: sorted.filter((t) => t.stop === null).length,
    closedEarlyLosses: losses.filter((t) => t.reason === "manual" && t.stop !== null).length,
    avgHoldMinutes: round(sorted.reduce((a, t) => a + (t.closedAt - t.openedAt), 0) / sorted.length / 60_000, 0),
    bySide: groups(sorted, (t) => [t.side > 0 ? "Long" : "Short"]),
    byStrategy: groups(sorted, (t) => [t.strategy || "No strategy noted"]),
    bySession: groups(sorted, (t) => {
      const s = sessionsAt(t.openedAt);
      return s.length ? s.map((x) => SESSION_NAMES[x]) : ["Between sessions"];
    }),
    byWeekday: groups(sorted, (t) => [WEEKDAYS[istFields(t.openedAt).getUTCDay()]]),
    bySymbol: groups(sorted, (t) => [t.symbol]),
  };
}
