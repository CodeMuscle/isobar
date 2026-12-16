import type { ClosedTrade, Desk, Position } from "./desk";
import { istDayStart } from "./time";

/** Every paper trade is this size, whoever opens it: the bot, a signal, the sizing page or the desk. */
export const PAPER_LOTS = 0.5;

/** "A good profit" after two wins: an open trade is closed once it is this many R in profit. */
export const GOOD_PROFIT_R = 1;

/** The most trades the sequence rule allows in one IST day. */
export const SEQUENCE_MAX = 3;

export type Outcome = "win" | "loss";

export interface SequenceState {
  /** Paper trades opened today (IST), open and closed. */
  taken: number;
  /** Results of today's first two trades, in the order they were opened, once each has closed. */
  results: Outcome[];
  /** Whether a new paper trade may open now. */
  allowNew: boolean;
  /** Two wins in a row: open trades close once they reach a good profit. */
  closeAtProfit: boolean;
  /** Two losses, then a third trade that has closed: everything still open closes now. */
  closeAll: boolean;
  /** Short label for chips and tables. */
  label: string;
  /** One sentence saying what the rule allows next. */
  detail: string;
}

/** Trades that count: paper trades only (MT5 and imported history are records, not this account's entries). */
const counts = (t: Pick<Position, "origin">) => t.origin !== "mt5" && t.origin !== "import" && t.origin !== "strategy";

const outcome = (t: ClosedTrade): Outcome => (t.pnl > 0 ? "win" : "loss");

/**
 * The trade sequence rule, read from today's paper trades:
 * - two wins in a row: no third trade, and open trades close at a good profit;
 * - two losses in a row: a third trade is allowed, then everything closes whatever it does;
 * - one win and one loss: a third trade is allowed, whatever the P&L.
 * The third trade waits until the first two have closed, since their results decide it.
 */
export function sequenceState(desk: Desk, now: number): SequenceState {
  const start = istDayStart(now);
  const closed = desk.closed.filter((t) => counts(t) && t.openedAt >= start);
  const open = desk.open.filter((t) => counts(t) && t.openedAt >= start);
  const today = [
    ...closed.map((t) => ({ t, done: true as const })),
    ...open.map((t) => ({ t, done: false as const })),
  ].sort((a, b) => a.t.openedAt - b.t.openedAt);
  const taken = today.length;
  const firstTwo = today.slice(0, 2);
  const results = firstTwo.filter((x) => x.done).map((x) => outcome(x.t as ClosedTrade));
  const base = { taken, results, closeAtProfit: false, closeAll: false };

  if (taken < 2)
    return {
      ...base,
      allowNew: true,
      label: taken ? "1 of 3 taken" : "No trades yet",
      detail: taken ? "A second trade is allowed." : "Up to three trades today; the first two decide the third.",
    };

  if (results.length < 2)
    return {
      ...base,
      allowNew: false,
      label: "Waiting on trades 1–2",
      detail: "The third trade waits until the first two close, since their results decide it.",
    };

  const [a, b] = results;
  const third = today[2];
  if (a === "win" && b === "win")
    return {
      ...base,
      allowNew: false,
      closeAtProfit: true,
      label: "Two wins: done",
      detail: `Two wins in a row, so no third trade today. Anything still open closes once it is ${GOOD_PROFIT_R}R in profit.`,
    };

  if (a === "loss" && b === "loss") {
    const thirdClosed = Boolean(third?.done);
    return {
      ...base,
      allowNew: !third,
      closeAll: thirdClosed,
      label: !third ? "Two losses: one more" : thirdClosed ? "Day closed" : "Third trade running",
      detail: !third
        ? "Two losses in a row: one more trade is allowed, then every trade closes whatever it does."
        : thirdClosed
          ? "The third trade after two losses has closed, so every trade is closed for the day."
          : "This is the third trade after two losses. When it closes, every trade closes.",
    };
  }

  return {
    ...base,
    allowNew: !third,
    label: !third ? "Win and loss: one more" : "3 of 3 taken",
    detail: !third
      ? "One win and one loss: a third trade is allowed, whatever the P&L."
      : "Three trades taken today. The next one is allowed tomorrow (IST).",
  };
}
