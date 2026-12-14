import type { CalendarEvent } from "./types";

/** Releases where a higher print is bad news for the currency. */
const INVERSE = [/unemployment rate/i, /jobless claims/i, /claimant count/i, /unemployment claims/i];

export interface Outcome {
  direction: "higher" | "lower";
  label: string;
  currencyUp: boolean;
  effect: string;
}

const CURRENCY_NAME: Record<string, string> = {
  USD: "Dollar",
  EUR: "Euro",
  GBP: "Pound",
  JPY: "Yen",
  AUD: "Aussie",
  NZD: "Kiwi",
  CAD: "Loonie",
  CHF: "Franc",
  CNY: "Yuan",
};

/**
 * A rule-of-thumb read for each side of the forecast. These are conventions, not predictions:
 * a stronger-than-forecast print usually lifts the currency; for USD, gold tends to move the other way.
 */
export function outcomesFor(event: CalendarEvent): Outcome[] | null {
  if (!event.forecast) return null;
  const inverse = INVERSE.some((re) => re.test(event.title));
  const name = CURRENCY_NAME[event.currency] ?? event.currency;
  const usd = event.currency === "USD";
  return (["higher", "lower"] as const).map((direction) => {
    const currencyUp = (direction === "higher") !== inverse;
    const effect = `${name} ${currencyUp ? "up" : "down"}${usd ? `, gold ${currencyUp ? "down" : "up"}` : ""}`;
    return {
      direction,
      label: `${direction === "higher" ? "Higher" : "Lower"} than ${event.forecast}`,
      currencyUp,
      effect,
    };
  });
}

/** Next high-impact release after `now`, plus any other high-impact releases at the same minute. */
export function nextHighImpact(events: CalendarEvent[], now: number) {
  const upcoming = events.filter((e) => e.impact === "high" && e.time > now).sort((a, b) => a.time - b.time);
  const first = upcoming[0];
  if (!first) return null;
  return { event: first, group: upcoming.filter((e) => e.time === first.time) };
}
