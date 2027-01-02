import { z } from "zod";
import { DEFAULT_TRADE_RULES } from "./trade-rules";
import type { ClosedTrade, Desk, Position } from "./desk";
import { instrumentMeta } from "./instruments";
import { sequenceState, type SequenceState } from "./sequence";
import { SESSIONS, sessionWindows } from "./sessions";
import { istDayStart } from "./time";
import type { CalendarEvent, Candle, InstrumentId } from "./types";

// ---------- settings ----------

export const settingsSchema = z.object({
  startBalance: z.number().positive(),
  riskPct: z.number().positive().max(10),
  targetRR: z.number().positive().max(20),
  maxTrades: z.number().int().positive().max(50),
  /** The account's P&L counts trades closed from this moment (IST midnight) once it has passed. */
  pnlFrom: z.number().optional(),
  /**
   * The bots' trade size as a share of normal, set by the owner (a restart plan uses 0.5): fixed-lot trades and the
   * desk plans' risk both scale by it. Left out, full size.
   */
  sizeFactor: z.number().min(0.1).max(1).optional(),
});
export type Settings = z.infer<typeof settingsSchema>;
/** A bot's lot size at the owner's size factor: at least 0.01, in steps of 0.01. */
export const scaledLots = (lots: number, factor: number | undefined) =>
  Math.max(0.01, Math.round(lots * (factor ?? 1) * 100) / 100);

export const DEFAULT_SETTINGS: Settings = { startBalance: 50_000, riskPct: 0.5, targetRR: 3, maxTrades: 3 };

export const SESSION_KEYS = ["asian", "london", "newyork", "between"] as const;
export type SessionKey = (typeof SESSION_KEYS)[number];
export const SESSION_LABEL: Record<SessionKey | "overlap", string> = {
  asian: "Asian",
  london: "London",
  newyork: "New York",
  overlap: "London–NY overlap",
  between: "Between sessions",
};

export const guardSchema = z.object({
  dailyLossPct: z.number().positive(),
  maxDailyDDPct: z.number().positive(),
  maxAccountDDPct: z.number().positive(),
  maxOpen: z.number().int().positive(),
  maxExposurePct: z.number().positive(),
  maxConsecLosses: z.number().int().positive(),
  spreadLimit: z.number().nonnegative(),
  newsBefore: z.number().int().nonnegative(),
  newsAfter: z.number().int().nonnegative(),
  newsBlock: z.boolean(),
  sessions: z.object({ asian: z.boolean(), london: z.boolean(), newyork: z.boolean(), between: z.boolean() }),
  /** The trade sequence rule (two wins stop the day, two losses allow one more, then close all). */
  sequenceRule: z.boolean().default(true),
  /** Per-trade rules checked before every order (see trade-rules.ts). All off until the owner sets them. */
  rules: z
    .object({ requireStop: z.boolean(), minRR: z.number().min(0).max(10), maxRiskPct: z.number().min(0).max(10) })
    .default(DEFAULT_TRADE_RULES),
});
export type Guard = z.infer<typeof guardSchema>;
export const DEFAULT_GUARD: Guard = {
  dailyLossPct: 2,
  maxDailyDDPct: 3,
  maxAccountDDPct: 8,
  maxOpen: 5,
  maxExposurePct: 5,
  maxConsecLosses: 3,
  spreadLimit: 0.35,
  newsBefore: 30,
  newsAfter: 15,
  newsBlock: true,
  sessions: { asian: true, london: true, newyork: true, between: false },
  sequenceRule: true,
  rules: DEFAULT_TRADE_RULES,
};

export const guardStateSchema = z.object({
  /** Pause new entries; open trades are still managed. */
  paused: z.boolean(),
  /** Stop automated trading (the bot). */
  stopped: z.boolean(),
  /**
   * Set when a loss, drawdown or losing-streak limit is hit. A daily limit's lock clears at the next 00:00 IST;
   * the account drawdown lock only by a manual reset. `id` is the check that set it.
   */
  lock: z.object({ reason: z.string(), at: z.number(), id: z.string().optional() }).nullable(),
  dayHigh: z.object({ day: z.number(), equity: z.number() }).nullable(),
  peak: z.number().nullable(),
  /**
   * Each open trade's price when the IST day `day` began, by position id, so the daily loss limit counts only
   * how far a carried-over trade moved today, not its whole loss since entry.
   */
  dayMarks: z
    .object({ day: z.number(), marks: z.record(z.string(), z.number()) })
    .nullable()
    .default(null),
  /** When the lock was last reset by hand, on any device: a lock set at or before this is a stale copy. */
  resetAt: z.number().default(0),
  /**
   * The account drawdown counts from here: the owner started a fresh high at this moment and equity. Closed
   * trades before it no longer set the peak.
   */
  peakFrom: z.object({ at: z.number(), equity: z.number() }).nullable().default(null),
});
export type GuardState = z.infer<typeof guardStateSchema>;
export const DEFAULT_GUARD_STATE: GuardState = {
  paused: false,
  stopped: false,
  lock: null,
  dayHigh: null,
  peak: null,
  dayMarks: null,
  resetAt: 0,
  peakFrom: null,
};

/** The last 5M close at or before the IST day's start, or null when the bars don't reach back that far. */
export function priceAtDayStart(c5: Candle[], dayStart: number): number | null {
  let px: number | null = null;
  for (const k of c5) {
    if (k.time * 1000 + 300_000 > dayStart) break;
    px = k.close;
  }
  return px;
}

/**
 * Today's marks for trades opened before the IST day began: kept where already set, otherwise gold's last 5M close
 * before the day began, or failing that the price now (the first moment this device saw the day).
 */
export function dayMarksFor(
  open: Position[],
  dayStart: number,
  prices: Prices,
  c5: Candle[],
  prev: GuardState["dayMarks"],
): NonNullable<GuardState["dayMarks"]> {
  const kept = prev?.day === dayStart ? prev.marks : {};
  const startGold = priceAtDayStart(c5, dayStart);
  const marks: Record<string, number> = {};
  for (const p of open) {
    if (p.openedAt >= dayStart) continue;
    const m = kept[p.id] ?? (p.symbol === "XAUUSD" ? startGold : null) ?? prices[p.symbol] ?? null;
    if (m != null) marks[p.id] = m;
  }
  return { day: dayStart, marks };
}

// ---------- account maths ----------

export type Prices = Partial<Record<InstrumentId, number | null>>;

export const pnlAt = (p: Pick<Position, "symbol" | "side" | "lots" | "entry">, price: number) =>
  (price - p.entry) * p.side * p.lots * instrumentMeta(p.symbol).lotMultiplier;

/** Loss from here if the stop is hit (0 when the stop already locks in profit; null without a stop). */
export function riskFromHere(p: Position, price: number): number | null {
  if (p.stop === null) return null;
  return Math.max(0, pnlAt(p, price) - pnlAt(p, p.stop));
}

export interface Summary {
  openCount: number;
  balance: number;
  floating: number;
  /** How far open trades moved since the IST day began (trades opened today: since entry). */
  floatingToday: number;
  equity: number;
  /** Loss if every stop is hit from current prices; positions without a stop count their whole floating value. */
  openRisk: number;
  exposurePct: number;
  unprotected: number;
  bookedToday: number;
  tradesToday: number;
  closedToday: number;
  consecutiveLosses: number;
  dayStartBalance: number;
  peakEquity: number;
  /** Today's trade sequence (two wins, two losses, or one of each). */
  sequence: SequenceState;
}

export function summarize(
  desk: Desk,
  settings: Settings,
  prices: Prices,
  now: number,
  guardState?: GuardState,
): Summary {
  const from = settings.pnlFrom !== undefined && now >= settings.pnlFrom ? settings.pnlFrom : null;
  const closed = [...desk.closed]
    .filter((c) => from === null || c.closedAt >= from)
    .sort((a, b) => a.closedAt - b.closedAt);
  const balance = settings.startBalance + closed.reduce((a, c) => a + c.pnl, 0);
  let floating = 0;
  let floatingToday = 0;
  let openRisk = 0;
  let unprotected = 0;
  const dayStart = istDayStart(now);
  const marks = guardState?.dayMarks?.day === dayStart ? guardState.dayMarks.marks : {};
  for (const p of desk.open) {
    const px = prices[p.symbol];
    if (px == null) continue;
    // A plan trade that took half off carries that profit until it closes.
    const f = pnlAt(p, px) + (p.manage?.banked ?? 0);
    floating += f;
    // A trade carried over from an earlier day counts from its price at the day's start; without a mark yet,
    // its whole result counts, the stricter reading.
    const mark = p.openedAt < dayStart ? marks[p.id] : undefined;
    floatingToday += mark === undefined ? f : pnlAt(p, px) - pnlAt(p, mark);
    const r = riskFromHere(p, px);
    if (r === null) unprotected++;
    else openRisk += r;
  }
  const equity = balance + floating;
  const today = closed.filter((c) => c.closedAt >= dayStart);
  const bookedToday = today.reduce((a, c) => a + c.pnl, 0);
  const tradesToday =
    desk.open.filter((p) => p.openedAt >= dayStart).length + today.filter((c) => c.openedAt >= dayStart).length;
  // Losses in a row today, since any manual reset: a streak never carries into the next day.
  const streakFrom = Math.max(dayStart, guardState?.resetAt ?? 0);
  let consecutiveLosses = 0;
  for (let i = closed.length - 1; i >= 0 && closed[i].closedAt >= streakFrom && closed[i].pnl < 0; i--)
    consecutiveLosses++;
  // Peak equity: the best closed balance so far, or the tracked live peak, whichever is higher. After a fresh
  // start of the high, only what came after it counts.
  const peakFrom = guardState?.peakFrom ?? null;
  let run = settings.startBalance;
  let peak = peakFrom ? peakFrom.equity : run;
  for (const c of closed) {
    run += c.pnl;
    if (!peakFrom || c.closedAt > peakFrom.at) peak = Math.max(peak, run);
  }
  peak = Math.max(peak, guardState?.peak ?? 0, equity);
  return {
    openCount: desk.open.length,
    balance,
    floating,
    floatingToday,
    equity,
    openRisk,
    exposurePct: equity > 0 ? (openRisk / equity) * 100 : 0,
    unprotected,
    bookedToday,
    tradesToday,
    closedToday: today.length,
    consecutiveLosses,
    dayStartBalance: balance - bookedToday,
    peakEquity: peak,
    sequence: sequenceState(desk, now),
  };
}

// ---------- sessions ----------

/** Which sessions a moment falls in (Tokyo hours stand for the Asian session). Empty means between sessions. */
export function sessionsAt(ms: number): ("asian" | "london" | "newyork" | "overlap")[] {
  const out: ("asian" | "london" | "newyork" | "overlap")[] = [];
  const inS = (id: string) =>
    sessionWindows(
      SESSIONS.find((s) => s.id === id)!,
      ms - 1,
      ms + 1,
    ).some((w) => ms >= w.start && ms < w.end);
  if (inS("tokyo")) out.push("asian");
  const l = inS("london");
  const n = inS("newyork");
  if (l) out.push("london");
  if (n) out.push("newyork");
  if (l && n) out.push("overlap");
  return out;
}

/** The single label a trade is filed under in the journal. */
export function primarySession(ms: number): SessionKey | "overlap" {
  const s = sessionsAt(ms);
  if (s.includes("overlap")) return "overlap";
  return (s.find((x) => x !== "overlap") as SessionKey | undefined) ?? "between";
}

// ---------- risk guard ----------

export interface Check {
  id: string;
  label: string;
  ok: boolean;
  /** Warn: allowed but close to the limit. */
  warn?: boolean;
  value: string;
  detail: string;
}

export function nextNewsBlock(
  events: CalendarEvent[],
  now: number,
  guard: Guard,
): { event: CalendarEvent; from: number; to: number } | null {
  const hi = events
    .filter((e) => e.impact === "high" && e.currency === "USD")
    .map((e) => ({ event: e, from: e.time - guard.newsBefore * 60_000, to: e.time + guard.newsAfter * 60_000 }))
    .filter((w) => w.to > now)
    .sort((a, b) => a.from - b.from);
  return hi[0] ?? null;
}

export function guardChecks(
  s: Summary,
  guard: Guard,
  gs: GuardState,
  spread: number | null,
  events: CalendarEvent[],
  now: number,
  fmt: (v: number) => string,
): Check[] {
  const dayLoss = s.bookedToday + s.floatingToday;
  const lossLimit = (s.dayStartBalance * guard.dailyLossPct) / 100;
  const dayHigh = gs.dayHigh && gs.dayHigh.day === istDayStart(now) ? Math.max(gs.dayHigh.equity, s.equity) : s.equity;
  const ddDay = dayHigh > 0 ? ((dayHigh - s.equity) / dayHigh) * 100 : 0;
  const ddAcc = s.peakEquity > 0 ? ((s.peakEquity - s.equity) / s.peakEquity) * 100 : 0;
  const news = nextNewsBlock(events, now, guard);
  const inNews = Boolean(news && now >= news.from && now < news.to);
  const sess = sessionsAt(now);
  const sessKey: SessionKey[] = sess.length ? (sess.filter((x) => x !== "overlap") as SessionKey[]) : ["between"];
  const sessOk = sessKey.some((k) => guard.sessions[k]);
  const near = (v: number, lim: number) => v >= lim * 0.8;
  return [
    {
      id: "dayloss",
      label: "Daily loss limit",
      ok: -dayLoss < lossLimit,
      warn: near(-dayLoss, lossLimit),
      value: `${fmt(dayLoss)} · limit ${fmt(lossLimit)} (${guard.dailyLossPct}%)`,
      detail: "Since the IST day began: trades closed today, plus how far open trades moved since then",
    },
    {
      id: "dailydd",
      label: "Maximum daily drawdown",
      ok: ddDay < guard.maxDailyDDPct,
      warn: near(ddDay, guard.maxDailyDDPct),
      value: `${ddDay.toFixed(2)}% of ${guard.maxDailyDDPct}%`,
      detail: `From today's highest equity ${fmt(dayHigh)}`,
    },
    {
      id: "accdd",
      label: "Maximum account drawdown",
      ok: ddAcc < guard.maxAccountDDPct,
      warn: near(ddAcc, guard.maxAccountDDPct),
      value: `${ddAcc.toFixed(2)}% of ${guard.maxAccountDDPct}%`,
      detail: `From the account's highest equity ${fmt(s.peakEquity)}`,
    },
    {
      id: "open",
      label: "Maximum open positions",
      ok: s.openCount < guard.maxOpen,
      value: `${s.openCount} of ${guard.maxOpen}`,
      detail: `Room for ${Math.max(0, guard.maxOpen - s.openCount)} more`,
    },
    {
      id: "exposure",
      label: "Maximum risk exposure",
      ok: s.exposurePct < guard.maxExposurePct && s.unprotected === 0,
      warn: near(s.exposurePct, guard.maxExposurePct),
      value: `${s.exposurePct.toFixed(2)}% of ${guard.maxExposurePct}%`,
      detail: s.unprotected ? `${s.unprotected} open trade(s) have no stop` : "Total loss if every stop is hit",
    },
    {
      id: "streak",
      label: "Consecutive losses",
      ok: s.consecutiveLosses < guard.maxConsecLosses,
      value: `${s.consecutiveLosses} of ${guard.maxConsecLosses}`,
      detail: "Counted from the latest closed trade",
    },
    ...(guard.sequenceRule
      ? [
          {
            id: "sequence",
            label: "Trade sequence rule",
            ok: s.sequence.allowNew,
            warn: s.sequence.closeAtProfit,
            value: `${s.sequence.label} · ${s.sequence.taken} of 3 today`,
            detail: s.sequence.detail,
          },
        ]
      : []),
    {
      id: "spread",
      label: "Spread limit",
      ok: spread === null || spread <= guard.spreadLimit,
      value: spread === null ? "No spread from the feed" : `$${spread.toFixed(2)} of $${guard.spreadLimit.toFixed(2)}`,
      detail: "XAUUSD, from the live bid and ask",
    },
    {
      id: "news",
      label: "News-event restriction",
      ok: !guard.newsBlock || !inNews,
      value: !guard.newsBlock
        ? "Off"
        : inNews
          ? `Blocked for ${news!.event.title}`
          : news
            ? `Next block ${formatIn(news.from - now)}`
            : "None near",
      detail: `Rule ${guard.newsBefore} min before, ${guard.newsAfter} after high-impact US data`,
    },
    {
      id: "session",
      label: "Trading session restriction",
      ok: sessOk,
      value: `${sessKey.map((k) => SESSION_LABEL[k]).join(" + ")} · ${sessOk ? "allowed" : "not allowed"}`,
      detail: `Allowed: ${
        SESSION_KEYS.filter((k) => guard.sessions[k])
          .map((k) => SESSION_LABEL[k])
          .join(", ") || "none"
      }`,
    },
  ];
}

export function formatIn(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 60) return `in ${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `in ${h}h ${m % 60}m` : `in ${Math.round(h / 24)}d`;
}

/** Why new entries are blocked right now, or null when they are allowed. */
export function entryBlock(checks: Check[], gs: GuardState): string | null {
  if (gs.lock) return `Risk lock: ${gs.lock.reason}`;
  if (gs.paused) return "New entries are paused";
  const bad = checks.find((c) => !c.ok);
  return bad ? `${bad.label}: ${bad.value}` : null;
}

/** Limits that lock the account until a manual reset. */
export const LOCKING = new Set(["dayloss", "dailydd", "accdd", "streak"]);
/** Locks that belong to one IST day and clear by themselves at the next 00:00 IST. */
export const DAILY_LOCKS = new Set(["dayloss", "dailydd", "streak"]);
const LOCK_LABELS: Record<string, string> = {
  dayloss: "Daily loss limit",
  dailydd: "Maximum daily drawdown",
  accdd: "Maximum account drawdown",
  streak: "Consecutive losses",
};

/** The check that set a lock: its saved id, or for an older lock, the label its reason starts with. */
export function lockKind(lock: { reason: string; id?: string }): string | null {
  if (lock.id) return lock.id;
  for (const [id, label] of Object.entries(LOCK_LABELS)) if (lock.reason.startsWith(label)) return id;
  return null;
}

/** True for a daily lock set before today's 00:00 IST: it has expired and should clear. */
export function dailyLockExpired(lock: { reason: string; at: number; id?: string } | null, now: number): boolean {
  if (!lock) return false;
  const kind = lockKind(lock);
  return kind !== null && DAILY_LOCKS.has(kind) && lock.at < istDayStart(now);
}

/** What the lock message says about how it clears. */
export const lockClears = (id: string) =>
  DAILY_LOCKS.has(id)
    ? "New trades are locked until 00:00 IST, or until you reset."
    : "New trades are locked until you reset.";

// ---------- analytics ----------

export interface Stats {
  trades: number;
  wins: number;
  losses: number;
  winRate: number | null;
  net: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  avgRR: number | null;
  expectancy: number | null;
  expectancyR: number | null;
  maxDD: number;
  maxDDPct: number;
}

/** Planned reward-to-risk at entry. */
export const plannedRR = (t: Pick<Position, "entry" | "stop" | "target">) =>
  t.stop !== null && t.target !== null && t.stop !== t.entry
    ? Math.abs(t.target - t.entry) / Math.abs(t.entry - t.stop)
    : null;

export const riskAtEntry = (t: Position) => (t.stop === null ? null : Math.abs(pnlAt(t, t.stop)));

export function stats(trades: ClosedTrade[], startBalance: number): Stats {
  const sorted = [...trades].sort((a, b) => a.closedAt - b.closedAt);
  const wins = sorted.filter((t) => t.pnl > 0);
  const losses = sorted.filter((t) => t.pnl <= 0);
  const gp = wins.reduce((a, t) => a + t.pnl, 0);
  const gl = -losses.reduce((a, t) => a + t.pnl, 0);
  const rrs = sorted.map(plannedRR).filter((x): x is number => x !== null);
  const rs = sorted
    .map((t) => {
      const r = riskAtEntry(t);
      return r ? t.pnl / r : null;
    })
    .filter((x): x is number => x !== null);
  let eq = startBalance;
  let peak = eq;
  let maxDD = 0;
  let maxDDPct = 0;
  for (const t of sorted) {
    eq += t.pnl;
    peak = Math.max(peak, eq);
    if (peak - eq > maxDD) {
      maxDD = peak - eq;
      maxDDPct = ((peak - eq) / peak) * 100;
    }
  }
  const n = sorted.length;
  return {
    trades: n,
    wins: wins.length,
    losses: losses.length,
    winRate: n ? (wins.length / n) * 100 : null,
    net: gp - gl,
    grossProfit: gp,
    grossLoss: gl,
    profitFactor: gl > 0 ? gp / gl : gp > 0 ? Infinity : null,
    avgWin: wins.length ? gp / wins.length : null,
    avgLoss: losses.length ? gl / losses.length : null,
    avgRR: rrs.length ? rrs.reduce((a, b) => a + b, 0) / rrs.length : null,
    expectancy: n ? (gp - gl) / n : null,
    expectancyR: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : null,
    maxDD,
    maxDDPct,
  };
}

export function equityCurve(trades: ClosedTrade[], startBalance: number) {
  let eq = startBalance;
  return [...trades].sort((a, b) => a.closedAt - b.closedAt).map((t) => ({ time: t.closedAt, equity: (eq += t.pnl) }));
}

export const strategyOf = (t: Pick<Position, "strategy">) => t.strategy || "Manual";
