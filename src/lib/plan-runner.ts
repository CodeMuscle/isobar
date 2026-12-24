import { z } from "zod";
import { type PlanRules, type PlanSetup, manageFor, newsBlackout, riskLots } from "./strategies/desk-plans";
import { formatIstTime } from "./time";
import type { CalendarEvent } from "./types";

/** Bars saved between visits (the 4H history the trend pullback's 200 EMA needs). */
export const barsSchema = z.array(
  z.object({ time: z.number(), open: z.number(), high: z.number(), low: z.number(), close: z.number() }),
);

export type PlanGate =
  | { ok: true; lots: number; manage: (fill: number, lots: number) => ReturnType<typeof manageFor> }
  | { ok: false; why: string };

/**
 * The checks a desk plan's setup passes before it may open, after the runner's own (switched off, daily rule,
 * schedule, risk lock): no entries around US CPI, NFP and FOMC, and a size that risks the set share of the account.
 */
export function planGate(
  x: PlanSetup,
  rules: PlanRules,
  events: CalendarEvent[],
  now: number,
  balance: number,
  price: number | null,
): PlanGate {
  const news = newsBlackout(events, now, rules.newsMinutes);
  if (news)
    return {
      ok: false,
      why: `${news.title} at ${formatIstTime(news.time)} IST: no plan entries ${rules.newsMinutes} min either side`,
    };
  if (x.stop === null) return { ok: false, why: "No stop" };
  const at = price ?? x.entry ?? x.stop;
  const lots = riskLots(balance, rules.riskPct, at, x.stop);
  if (lots < 0.01)
    return {
      ok: false,
      why: `${rules.riskPct}% of the $${Math.round(balance).toLocaleString("en-US")} balance is under 0.01 lot at this stop`,
    };
  const side = x.direction === "long" ? 1 : -1;
  const stop = x.stop;
  return { ok: true, lots, manage: (fill, l) => manageFor(x.spec, side, fill, stop, l) };
}

export const isPlanSetup = (x: object): x is PlanSetup => "spec" in x;
