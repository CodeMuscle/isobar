import { closedR } from "./build-report";
import type { ClosedTrade } from "./desk";
import { driftOf } from "./drift";
import { formatNumber } from "./format";
import { historyShortfall, type ReviewReport } from "./review";
import { IST_OFFSET_MS } from "./time";

const DAY_MS = 864e5;
/** The summary goes out on Sunday from this IST hour, once the week's trading is over. */
export const SUMMARY_HOUR_IST = 18;
/** Telegram takes 12 labelled lines: week, totals, these, others, balance and the backtest line. */
const SHOWN_STRATEGIES = 7;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Monday 00:00 IST of the IST week holding `ms`. */
export function istWeekStart(ms: number): number {
  const d = new Date(ms + IST_OFFSET_MS);
  d.setUTCHours(0, 0, 0, 0);
  const back = (d.getUTCDay() + 6) % 7; // days since Monday
  return d.getTime() - back * DAY_MS - IST_OFFSET_MS;
}

/** The week (its Monday start) whose summary is due now, or null: Sunday from 6 PM IST, once per week. */
export function summaryDue(now: number, lastSent: number): number | null {
  const ist = new Date(now + IST_OFFSET_MS);
  if (ist.getUTCDay() !== 0 || ist.getUTCHours() < SUMMARY_HOUR_IST) return null;
  const week = istWeekStart(now);
  return week === lastSent ? null : week;
}

const day = (ms: number) => {
  const d = new Date(ms + IST_OFFSET_MS);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};
const usd = (v: number) => `${v < 0 ? "−" : "+"}$${formatNumber(Math.abs(v), 0)}`;
const r = (v: number) => `${v < 0 ? "−" : "+"}${Math.abs(v).toFixed(1)}R`;
const isBot = (t: ClosedTrade) =>
  !!t.strategy && t.reason !== "import" && (t.origin === "strategy" || t.origin === "bot" || t.id.startsWith("srv-"));

/**
 * The week's summary as labelled lines for Telegram: the bot's trades closed Monday to Sunday IST, by strategy,
 * the balance and its change over the week, and which strategies are behind their backtest. A trade closed in
 * parts counts once, in the week its last part closed.
 */
export function weeklySummary(
  closed: ClosedTrade[],
  balance: number,
  week: number,
  review: Pick<ReviewReport, "strategies" | "dataFrom" | "dataTo"> | null | undefined,
): [string, string][] {
  const end = week + 7 * DAY_MS;
  const inWeek = closed.filter((t) => t.closedAt >= week && t.closedAt < end);
  // One entry per bot trade: its parts added up.
  const trades = new Map<string, { name: string; pnl: number; r: number; last: number }>();
  for (const t of closed.filter(isBot)) {
    const id = t.id.split("~")[0];
    const cur = trades.get(id) ?? { name: t.strategy!.replace(/^Runner: /, ""), pnl: 0, r: 0, last: 0 };
    cur.pnl += t.pnl;
    cur.r += closedR(t) ?? 0;
    cur.last = Math.max(cur.last, t.closedAt);
    trades.set(id, cur);
  }
  const week_ = [...trades.values()].filter((t) => t.last >= week && t.last < end);
  const fields: [string, string][] = [["Week", `${day(week)} – ${day(end - 1)} (IST)`]];

  if (!week_.length) fields.push(["Bot trades", "None closed this week"]);
  else {
    const won = week_.filter((t) => t.pnl > 0).length;
    const pnl = week_.reduce((a, t) => a + t.pnl, 0);
    const rs = week_.reduce((a, t) => a + t.r, 0);
    fields.push(["Bot trades", `${week_.length} closed, ${won} won · ${usd(pnl)} · ${r(rs)}`]);
    const by = new Map<string, typeof week_>();
    for (const t of week_) by.set(t.name, [...(by.get(t.name) ?? []), t]);
    const rows = [...by].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    for (const [name, ts] of rows.slice(0, SHOWN_STRATEGIES)) {
      const p = ts.reduce((a, t) => a + t.pnl, 0);
      const x = ts.reduce((a, t) => a + t.r, 0);
      fields.push([
        name.slice(0, 40),
        `${ts.length} trade${ts.length === 1 ? "" : "s"}, ${ts.filter((t) => t.pnl > 0).length} won · ${usd(p)} · ${r(x)}`,
      ]);
    }
    if (rows.length > SHOWN_STRATEGIES) fields.push(["Others", `${rows.length - SHOWN_STRATEGIES} more strategies`]);
  }

  const weekPnl = inWeek.reduce((a, t) => a + t.pnl, 0);
  const startBal = balance - weekPnl;
  const pct = startBal > 0 ? (weekPnl / startBal) * 100 : 0;
  fields.push([
    "Balance",
    `$${formatNumber(balance, 0)} (${usd(weekPnl)}, ${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(2)}% this week, all closed trades)`,
  ]);

  const behind =
    review === undefined
      ? "Couldn't read the strategy review this time"
      : !review || historyShortfall(review)
        ? "No review on 3+ years of history yet, so nothing to compare with"
        : (() => {
            const d = driftOf(closed, review);
            return d.length
              ? `Behind their backtest: ${d.map((x) => x.strategy).join(", ")}`
              : "No strategy is clearly behind its backtest";
          })();
  fields.push(["Against the backtest", behind]);
  return fields;
}
