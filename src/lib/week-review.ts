/**
 * One IST week (Monday to Sunday) of closed paper trades: totals, the balance through the week, each day,
 * each strategy or source, and the best and worst trades. Trades count in the week they closed.
 */
import { closedR } from "./build-report";
import type { ClosedTrade } from "./desk";
import { groupOf } from "./drawdown";
import { istWeekStart } from "./weekly";

const DAY_MS = 864e5;

export interface WeekReview {
  week: number;
  end: number;
  trades: number;
  won: number;
  pnl: number;
  /** Sum of R over the trades that had a stop. */
  r: number;
  startBalance: number;
  endBalance: number;
  /** The closed balance after each trade, from the week's opening balance. */
  curve: { t: number; balance: number }[];
  /** Monday first; seven entries. */
  byDay: { day: number; trades: number; pnl: number }[];
  byGroup: { name: string; trades: number; won: number; pnl: number }[];
  best: ClosedTrade[];
  worst: ClosedTrade[];
}

export function weekReview(closed: ClosedTrade[], startBalance: number, week: number): WeekReview {
  const end = week + 7 * DAY_MS;
  const sorted = [...closed].sort((a, b) => a.closedAt - b.closedAt);
  const before = sorted.filter((t) => t.closedAt < week).reduce((a, t) => a + t.pnl, 0);
  const inWeek = sorted.filter((t) => t.closedAt >= week && t.closedAt < end);
  const open = startBalance + before;

  let bal = open;
  const curve = [{ t: week, balance: open }];
  for (const t of inWeek) {
    bal += t.pnl;
    curve.push({ t: t.closedAt, balance: bal });
  }

  const byDay = Array.from({ length: 7 }, (_, i) => ({ day: week + i * DAY_MS, trades: 0, pnl: 0 }));
  const groups = new Map<string, { name: string; trades: number; won: number; pnl: number }>();
  for (const t of inWeek) {
    const d = byDay[Math.min(6, Math.floor((t.closedAt - week) / DAY_MS))];
    d.trades++;
    d.pnl += t.pnl;
    const { name } = groupOf(t);
    const g = groups.get(name) ?? { name, trades: 0, won: 0, pnl: 0 };
    g.trades++;
    if (t.pnl > 0) g.won++;
    g.pnl += t.pnl;
    groups.set(name, g);
  }

  const pnl = inWeek.reduce((a, t) => a + t.pnl, 0);
  const byPnl = [...inWeek].sort((a, b) => b.pnl - a.pnl);
  return {
    week,
    end,
    trades: inWeek.length,
    won: inWeek.filter((t) => t.pnl > 0).length,
    pnl,
    r: inWeek.reduce((a, t) => a + (closedR(t) ?? 0), 0),
    startBalance: open,
    endBalance: open + pnl,
    curve,
    byDay,
    byGroup: [...groups.values()].sort((a, b) => b.trades - a.trades || a.name.localeCompare(b.name)),
    best: byPnl.filter((t) => t.pnl > 0).slice(0, 3),
    worst: [...byPnl]
      .reverse()
      .filter((t) => t.pnl < 0)
      .slice(0, 3),
  };
}

/** Monday starts of every week from the first trade's week to this one, newest first. */
export function reviewWeeks(closed: Pick<ClosedTrade, "closedAt">[], now: number): number[] {
  const last = istWeekStart(now);
  const first = closed.length ? istWeekStart(Math.min(...closed.map((t) => t.closedAt))) : last;
  const out: number[] = [];
  // Weeks are 7 days in IST, which has no daylight saving.
  for (let w = last; w >= first && out.length < 520; w -= 7 * DAY_MS) out.push(w);
  return out;
}
