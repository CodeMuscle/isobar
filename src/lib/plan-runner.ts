import { z } from "zod";
import type { Position } from "./desk";
import {
  DAILY_BREAKOUT,
  type PlanRules,
  type PlanSetup,
  manageFor,
  newsBlackout,
  riskLots,
  TURTLE,
} from "./strategies/desk-plans";
import { formatIstTime } from "./time";
import type { CalendarEvent } from "./types";

/** Bars saved between visits (the 4H history the trend pullback's 200 EMA needs). */
export const barsSchema = z.array(
  z.object({ time: z.number(), open: z.number(), high: z.number(), low: z.number(), close: z.number() }),
);

export type PlanGate =
  | {
      ok: true;
      lots: number;
      manage: (fill: number, lots: number) => ReturnType<typeof manageFor>;
      /** Why the size was cut, when it was. */
      note?: string;
    }
  | { ok: false; why: string };

type Held = Pick<Position, "strategy" | "side" | "symbol">;

/**
 * A Turtle breakout is always a Daily breakout swing breakout too (a 55-day high is also a 20-day high), so the
 * two trade the same move. While Daily breakout swing already holds the move, a Turtle trade opens at half size,
 * so the pair doesn't put two full trades' risk on one move.
 */
export function sharesMove(x: PlanSetup, open: Held[]): boolean {
  if (x.strategy !== TURTLE) return false;
  const side = x.direction === "long" ? 1 : -1;
  return open.some((p) => p.strategy === DAILY_BREAKOUT && p.side === side && p.symbol === "XAUUSD");
}

/**
 * The checks a desk plan's setup passes before it may open, after the runner's own (switched off, daily rule,
 * schedule, risk lock): no entries around US CPI, NFP and FOMC, and a size that risks the set share of the account
 * (half that for a Turtle trade on a move Daily breakout swing already holds).
 */
export function planGate(
  x: PlanSetup,
  rules: PlanRules,
  events: CalendarEvent[],
  now: number,
  balance: number,
  price: number | null,
  open: Held[] = [],
): PlanGate {
  const news = newsBlackout(events, now, rules.newsMinutes);
  if (news)
    return {
      ok: false,
      why: `${news.title} at ${formatIstTime(news.time)} IST: no plan entries ${rules.newsMinutes} min either side`,
    };
  if (x.stop === null) return { ok: false, why: "No stop" };
  const at = price ?? x.entry ?? x.stop;
  const half = sharesMove(x, open);
  const risk = half ? rules.riskPct / 2 : rules.riskPct;
  const why = half ? "half size: Daily breakout swing already holds this move" : null;
  const lots = riskLots(balance, risk, at, x.stop);
  if (lots < 0.01)
    return {
      ok: false,
      why: `${risk}% of the $${Math.round(balance).toLocaleString("en-US")} balance is under 0.01 lot at this stop${why ? ` (${why})` : ""}`,
    };
  const side = x.direction === "long" ? 1 : -1;
  const stop = x.stop;
  return {
    ok: true,
    lots,
    manage: (fill, l) => manageFor(x.spec, side, fill, stop, l),
    ...(why ? { note: `${risk}% risk, ${why}` } : {}),
  };
}

export const isPlanSetup = (x: object): x is PlanSetup => "spec" in x;
