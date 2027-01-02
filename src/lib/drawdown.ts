import type { GuardState, Settings } from "./account";
import type { ClosedTrade } from "./desk";
import { istDayStart } from "./time";

/** A strategy makes the restart plan's switch-off list when it lost this share of the drop or more... */
export const OFF_SHARE = 0.25;
/** ...over at least this many trades, so one unlucky trade doesn't switch a strategy off. */
export const OFF_MIN_TRADES = 3;
/** The restart plan's trade size, as a share of normal. */
export const RESTART_SIZE = 0.5;

export interface DrawdownGroup {
  name: string;
  trades: number;
  won: number;
  pnl: number;
  /** Its share of the closed trades' loss since the peak, 0–1 (0 when it made money). */
  share: number;
  /** A strategy the bots trade, so the plan can switch it off. */
  bot: boolean;
}

export interface DrawdownView {
  /** When the closed balance last set its high (or the owner's fresh high): null while it never rose above the start. */
  peakAt: number | null;
  /** The balance then. */
  peakBalance: number;
  /** Trades closed since that high, added up. */
  closedPnl: number;
  trades: number;
  won: number;
  byStrategy: DrawdownGroup[];
  byDay: { day: number; pnl: number; trades: number }[];
  worst: { id: string; name: string; pnl: number; closedAt: number; side: 1 | -1 }[];
  /** The longest run of losing trades since the high. */
  streak: { length: number; pnl: number; from: number; to: number } | null;
}

const isBot = (t: ClosedTrade) =>
  !!t.strategy && t.reason !== "import" && (t.origin === "strategy" || t.origin === "bot" || t.id.startsWith("srv-"));

/** The group a trade counts in: its strategy for the bots' trades, otherwise where it came from. */
export function groupOf(t: ClosedTrade): { name: string; bot: boolean } {
  if (isBot(t)) return { name: t.strategy!.replace(/^Runner: /, ""), bot: true };
  if (t.origin === "agent") return { name: "AI agent trades", bot: false };
  if (t.origin === "mt5" || t.reason === "import") return { name: "Imported trades", bot: false };
  return { name: t.strategy ? `${t.strategy} (by hand)` : "Manual trades", bot: false };
}

/**
 * Where the account's drawdown came from: the closed trades since the balance last set its high (or since the
 * owner's fresh high), by strategy and by IST day, the worst of them and the longest losing run. Counts the same
 * trades as the account summary, so the numbers add up to its closed part of the drop.
 */
export function drawdownView(
  closedAll: ClosedTrade[],
  settings: Pick<Settings, "startBalance" | "pnlFrom">,
  guardState: Pick<GuardState, "peakFrom"> | null,
  now: number,
): DrawdownView {
  const from = settings.pnlFrom !== undefined && now >= settings.pnlFrom ? settings.pnlFrom : null;
  const closed = closedAll.filter((c) => from === null || c.closedAt >= from).sort((a, b) => a.closedAt - b.closedAt);
  const fresh = guardState?.peakFrom ?? null;
  let run = settings.startBalance;
  let peakBalance = fresh ? fresh.equity : run;
  let peakAt: number | null = fresh ? fresh.at : null;
  let peakIdx = -1;
  closed.forEach((c, i) => {
    run += c.pnl;
    if (fresh && c.closedAt <= fresh.at) {
      peakIdx = i;
      return;
    }
    if (run >= peakBalance) {
      peakBalance = run;
      peakAt = c.closedAt;
      peakIdx = i;
    }
  });
  const since = closed.slice(peakIdx + 1);
  const closedPnl = since.reduce((a, c) => a + c.pnl, 0);
  const lost = since.filter((c) => c.pnl < 0).reduce((a, c) => a - c.pnl, 0);

  const groups = new Map<string, DrawdownGroup>();
  for (const t of since) {
    const { name, bot } = groupOf(t);
    const g = groups.get(name) ?? { name, trades: 0, won: 0, pnl: 0, share: 0, bot };
    g.trades++;
    if (t.pnl > 0) g.won++;
    g.pnl += t.pnl;
    groups.set(name, g);
  }
  const byStrategy = [...groups.values()]
    .map((g) => ({ ...g, share: g.pnl < 0 && lost > 0 ? -g.pnl / lost : 0 }))
    .sort((a, b) => a.pnl - b.pnl);

  const days = new Map<number, { day: number; pnl: number; trades: number }>();
  for (const t of since) {
    const day = istDayStart(t.closedAt);
    const d = days.get(day) ?? { day, pnl: 0, trades: 0 };
    d.pnl += t.pnl;
    d.trades++;
    days.set(day, d);
  }

  type Run = { length: number; pnl: number; from: number; to: number };
  let streak: Run | null = null;
  let length = 0;
  let pnl = 0;
  let start = 0;
  for (const t of since) {
    if (t.pnl >= 0) {
      length = 0;
      pnl = 0;
      continue;
    }
    if (length === 0) start = t.closedAt;
    length++;
    pnl += t.pnl;
    if (!streak || length > streak.length || (length === streak.length && pnl < streak.pnl))
      streak = { length, pnl, from: start, to: t.closedAt };
  }

  return {
    peakAt,
    peakBalance,
    closedPnl,
    trades: since.length,
    won: since.filter((t) => t.pnl > 0).length,
    byStrategy,
    byDay: [...days.values()].sort((a, b) => a.day - b.day),
    worst: since
      .filter((t) => t.pnl < 0)
      .sort((a, b) => a.pnl - b.pnl)
      .slice(0, 5)
      .map((t) => ({ id: t.id, name: groupOf(t).name, pnl: t.pnl, closedAt: t.closedAt, side: t.side })),
    streak,
  };
}

export interface RestartPlan {
  /** Start the drawdown from today's equity, so the account limit stops holding new trades. */
  freshHigh: boolean;
  /** Trade at RESTART_SIZE of normal until the owner changes it back. */
  halfSize: boolean;
  /** Bot strategies that lost OFF_SHARE of the drop or more, over OFF_MIN_TRADES trades or more. */
  switchOff: string[];
}

/** The cautious restart the breakdown suggests. Nothing applies until the owner confirms it. */
export function restartPlan(view: DrawdownView, sizeFactor: number | undefined, alreadyOff: string[]): RestartPlan {
  return {
    freshHigh: true,
    halfSize: (sizeFactor ?? 1) > RESTART_SIZE,
    switchOff: view.byStrategy
      .filter((g) => g.bot && g.pnl < 0 && g.share >= OFF_SHARE && g.trades >= OFF_MIN_TRADES)
      .map((g) => g.name)
      .filter((n) => !alreadyOff.includes(n)),
  };
}
