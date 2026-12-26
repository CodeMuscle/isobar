import { z } from "zod";
import { DAILY_BREAKOUT, LONDON_RANGE, NR7, NY_OPEN_RANGE, TREND_PULLBACK, TURTLE } from "./strategies/desk-plans";

export const ENTRY_TYPES = {
  pullback: "Pullback to the fast EMA",
  breakout: "Breakout of recent high or low",
  cross: "EMA crossover",
  rsi: "RSI reversal from 30 or 70",
  scanner: "A scanner strategy",
} as const;
export type EntryType = keyof typeof ENTRY_TYPES;

export const paramsSchema = z.object({
  direction: z.enum(["long", "short", "both"]),
  entry: z.enum(Object.keys(ENTRY_TYPES) as [EntryType, ...EntryType[]]),
  /** Scanner strategy name, for entry "scanner". */
  scanner: z.string(),
  fast: z.number().int().min(2).max(200),
  slow: z.number().int().min(3).max(400),
  rsiLevel: z.number().min(1).max(99),
  breakoutLookback: z.number().int().min(2).max(200),
  stopType: z.enum(["structure", "atr"]),
  structureLookback: z.number().int().min(2).max(200),
  stopBuffer: z.number().min(0),
  atrMult: z.number().positive().max(20),
  targetRR: z.number().positive().max(20),
  riskPct: z.number().positive().max(10),
  maxPerDay: z.number().int().min(1).max(50),
  exitOnCross: z.boolean(),
  timeExit: z.number().int().min(0).max(500),
  newsWindow: z.number().int().min(0).max(240),
  useTrend: z.boolean(),
  useRsi: z.boolean(),
  newsFilter: z.boolean(),
  sessions: z.object({ asian: z.boolean(), london: z.boolean(), newyork: z.boolean() }),
});
export type Params = z.infer<typeof paramsSchema>;

export const TEXT_FIELDS = {
  trend: "Trend conditions",
  entry: "Entry conditions",
  confirm: "Confirmation conditions",
  exit: "Exit conditions",
  stop: "Stop-loss rules",
  target: "Take-profit rules",
  sessions: "Trading session filters",
  news: "News filters",
  risk: "Risk limits",
  noTrade: "No-trade conditions",
} as const;
export type TextKey = keyof typeof TEXT_FIELDS;

const versionSchema = z.object({
  v: z.number().int().positive(),
  savedAt: z.number(),
  note: z.string(),
  params: paramsSchema,
  text: z.record(z.string(), z.string()),
});
export type Version = z.infer<typeof versionSchema>;
export const strategySchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(80),
  description: z.string(),
  versions: z.array(versionSchema).min(1),
});
export type RuleStrategy = z.infer<typeof strategySchema>;
export const rulebookSchema = z.array(strategySchema);

export const BASE_PARAMS: Params = {
  direction: "long",
  entry: "pullback",
  scanner: "Liquidity sweep + BOS",
  fast: 20,
  slow: 50,
  rsiLevel: 50,
  breakoutLookback: 20,
  stopType: "structure",
  structureLookback: 10,
  stopBuffer: 0.5,
  atrMult: 1.5,
  targetRR: 3,
  riskPct: 0.5,
  maxPerDay: 3,
  exitOnCross: false,
  timeExit: 0,
  newsWindow: 30,
  useTrend: true,
  useRsi: true,
  newsFilter: true,
  sessions: { asian: false, london: true, newyork: true },
};

/** The three gold playbook setups, as rulebook entries that backtest through the scanner. */
export function playbookStrategies(now: number): RuleStrategy[] {
  const v = (p: Partial<Params>, text: Record<string, string>): Version[] => [
    {
      v: 1,
      savedAt: now,
      note: "Playbook setup",
      params: {
        ...BASE_PARAMS,
        direction: "both",
        entry: "scanner",
        stopType: "structure",
        stopBuffer: 0,
        useTrend: false,
        useRsi: false,
        ...p,
      },
      text,
    },
  ];
  return [
    {
      id: "playbook-mss",
      name: "Liquidity Sweep + MSS",
      description: "15M setup / 5M entry · Target 1:3",
      versions: v(
        { scanner: "Liquidity Sweep + MSS", targetRR: 3 },
        {
          entry: "A 15M candle wicks through a swing high or low and closes back inside (the sweep).",
          confirm: "On 5M, a market structure shift: a close through the last 5M swing the other way.",
          stop: "Beyond the sweep's extreme, plus a tenth of the 15M ATR.",
          target: "1:3.",
        },
      ),
    },
    {
      id: "playbook-pdhl",
      name: "Previous Day High/Low Reversal",
      description: "15M setup / 5M entry · Target 1:2–4",
      versions: v(
        { scanner: "Previous Day High/Low Reversal", targetRR: 3 },
        {
          entry: "A 15M candle trades through the previous New York day's high or low and closes back inside.",
          confirm: "On 5M, a structure shift the other way or a close beyond the rejection candle.",
          stop: "Beyond the run's extreme.",
          target: "The previous day's middle or the nearest swing, kept between 1:2 and 1:4.",
        },
      ),
    },
    {
      id: "playbook-snd",
      name: "Supply and Demand",
      description: "4H zones / 1H confirmation · Target 1:2–4",
      versions: v(
        { scanner: "Supply and Demand", targetRR: 3 },
        {
          entry:
            "A 4H zone: a base candle followed by an impulse of at least 1.2 ATR. Valid until a 4H close goes through it.",
          confirm: "A 1H candle taps the zone and closes back out of it.",
          stop: "Beyond the zone's far edge.",
          target: "The opposite zone or swing, kept between 1:2 and 1:4.",
        },
      ),
    },
  ];
}

/**
 * The desk plans and the backtest-only plans, as rulebook entries that backtest through their own engine (lib/plan-backtest).
 * Only the risk and the plan's name are read from the settings; the rest is the plan's own rule.
 */
export function deskPlanStrategies(now: number): RuleStrategy[] {
  const v = (scanner: string, text: Record<string, string>): Version[] => [
    {
      v: 1,
      savedAt: now,
      note: "Desk plan",
      params: {
        ...BASE_PARAMS,
        direction: "both",
        entry: "scanner",
        scanner,
        riskPct: 0.5,
        useTrend: false,
        useRsi: false,
        newsFilter: true,
        sessions: { asian: true, london: true, newyork: true },
      },
      text,
    },
  ];
  return [
    {
      id: "plan-trend-pullback",
      name: TREND_PULLBACK,
      description: "4H direction / 1H entry · Half at 2R, trail the rest",
      versions: v(TREND_PULLBACK, {
        entry:
          "4H: long only above the 200 EMA with the 50 EMA above it; short in reverse. 1H: price pulls back to the 20 or 50 EMA.",
        confirm: "A 1H candle closes back in the trend's direction, beyond the EMA it touched.",
        stop: "Beyond the last 1H swing, or 1.5× ATR(14) when there is no swing within 3 ATR.",
        target: "Half off at 2R with the stop to entry; the rest trails 1.5 ATR behind the best price.",
      }),
    },
    {
      id: "plan-london-range",
      name: LONDON_RANGE,
      description: "15M · Asian range 5:30 AM–12:30 PM IST · Out by the NY close",
      versions: v(LONDON_RANGE, {
        entry: "Mark the Asian range high and low, 5:30 AM to 12:30 PM IST.",
        confirm:
          "The first 15M close outside it after London opens at 1:30 PM IST. Skip days when the range is unusually wide.",
        stop: "The other side of the range.",
        target: "1 to 1.5× the range (set on the Strategy report); anything still open closes at the New York close.",
      }),
    },
    {
      id: "plan-daily-breakout",
      name: DAILY_BREAKOUT,
      description: "Daily · 20-day high/low breakout · Holds days to weeks",
      versions: v(DAILY_BREAKOUT, {
        entry: "Buy a daily close above the 20-day high; sell a close below the 20-day low.",
        confirm: "The close itself. Few trades, wide stops.",
        stop: "2× ATR(14), trailed behind the best price.",
        target: "None fixed: the trailing stop takes it out.",
      }),
    },
    {
      id: "plan-turtle",
      name: TURTLE,
      description: "Daily · 55-day breakout, 20-day exit · The Turtles' System 2",
      versions: v(TURTLE, {
        entry: "Buy a daily close above the 55-day high; sell a close below the 55-day low.",
        confirm:
          "The close itself. The original Turtles entered intraday on a stop order and added units; this does neither.",
        stop: "2N, where N is ATR(20). Each day the stop moves up to the 20-day low (down to the 20-day high for a short).",
        target: "None fixed: the 20-day exit takes it out.",
      }),
    },
    {
      id: "plan-ny-open-range",
      name: NY_OPEN_RANGE,
      description: "Backtest only · 15M · 9:30–10:00 AM New York range",
      versions: v(NY_OPEN_RANGE, {
        entry: "Mark the high and low of 9:30 to 10:00 AM New York.",
        confirm: "The first 15M close outside it between 10:00 AM and noon New York.",
        stop: "The other side of the range.",
        target: "2R; anything still open closes at the New York close. The runner does not trade it.",
      }),
    },
    {
      id: "plan-nr7",
      name: NR7,
      description: "Backtest only · 1H · Breakout from the narrowest day of 7",
      versions: v(NR7, {
        entry: "A day with the narrowest high-to-low range of the last seven (NR7).",
        confirm: "On the next day, the first 1H close outside the NR7 day's range.",
        stop: "The other side of the NR7 day's range.",
        target: "2R; anything still open closes at the New York close. The runner does not trade it.",
      }),
    },
  ];
}

/** Starter strategies a new device begins with; the user edits or deletes them. */
export function starterRulebook(now: number): RuleStrategy[] {
  const v = (n: number, note: string, p: Partial<Params>, at = now): Version => ({
    v: n,
    savedAt: at,
    note,
    params: { ...BASE_PARAMS, ...p },
    text: {},
  });
  return [
    ...playbookStrategies(now),
    ...deskPlanStrategies(now),
    {
      id: "ema-pullback",
      name: "EMA trend pullback",
      description: "Buy pullbacks to the 20 EMA while it is above the 50 EMA.",
      versions: [
        v(1, "First version", { useRsi: false, targetRR: 2, riskPct: 1 }, now - 1),
        v(2, "Added RSI confirmation, target 1:3, risk cut to 0.5%", {}),
      ],
    },
    {
      id: "breakout-retest",
      name: "Breakout and retest",
      description: "Trade a close beyond the last 20 candles' range in the trend's direction.",
      versions: [v(1, "First version", { entry: "breakout", direction: "both", stopType: "atr", targetRR: 2 })],
    },
    {
      id: "rsi-reversal",
      name: "RSI reversal",
      description: "Fade RSI turning back from 30 or 70, against stretched moves.",
      versions: [
        v(1, "First version", {
          entry: "rsi",
          direction: "both",
          useTrend: false,
          useRsi: false,
          stopType: "atr",
          atrMult: 1.2,
          targetRR: 2,
          sessions: { asian: true, london: true, newyork: true },
        }),
      ],
    },
  ];
}

const sessionsText = (s: Params["sessions"]) => {
  const on = [s.asian && "Asian", s.london && "London", s.newyork && "New York"].filter(Boolean);
  return on.length === 3 ? "All sessions" : on.length ? on.join(", ") : "None (no trades)";
};

/** The settings as plain rows, for the rulebook and the backtest page. */
export function summarize(p: Params): [string, string][] {
  const dir = p.direction === "long" ? "bullish" : p.direction === "short" ? "bearish" : "bullish or bearish";
  const entry =
    p.entry === "pullback"
      ? `Valid ${dir} setup (pullback to EMA ${p.fast})`
      : p.entry === "breakout"
        ? `Close beyond the last ${p.breakoutLookback} candles' high or low`
        : p.entry === "cross"
          ? `EMA ${p.fast} crosses EMA ${p.slow}`
          : p.entry === "rsi"
            ? "RSI turns back up from 30 or down from 70"
            : `Scanner: ${p.scanner}`;
  return [
    [
      "Trend",
      p.useTrend
        ? `EMA ${p.fast} ${p.direction === "short" ? "below" : "above"} EMA ${p.slow}${p.direction === "both" ? " (or below, for sells)" : ""}`
        : "No trend filter",
    ],
    [
      "Confirmation",
      p.useRsi ? `RSI ${p.direction === "short" ? `below ${100 - p.rsiLevel}` : `above ${p.rsiLevel}`}` : "None",
    ],
    ["Entry", entry],
    [
      "Stop loss",
      p.stopType === "structure"
        ? `Structure: last ${p.structureLookback} candles, $${p.stopBuffer} buffer`
        : `${p.atrMult} × ATR 14`,
    ],
    ["Target", `1:${p.targetRR} R:R`],
    [
      "Exit",
      ["Target or stop", p.exitOnCross && "EMA cross against", p.timeExit > 0 && `after ${p.timeExit} candles`]
        .filter(Boolean)
        .join(", "),
    ],
    ["Risk", `${p.riskPct}%`],
    ["Sessions", sessionsText(p.sessions)],
    ["News", p.newsFilter ? `Skip ${p.newsWindow} min either side of high-impact news` : "No news filter"],
    ["Direction", p.direction === "long" ? "Buys only" : p.direction === "short" ? "Sells only" : "Buys and sells"],
    ["Max trades a day", String(p.maxPerDay)],
  ];
}

export const latest = (s: RuleStrategy) => s.versions[s.versions.length - 1];
