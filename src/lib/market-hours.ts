import { fxWeek, tzOffsetMs } from "./sessions";

/**
 * Whether spot gold, WTI and Nasdaq 100 CFDs normally trade at `now`: Sunday 5 PM to Friday 5 PM
 * New York time, less the daily 5–6 PM New York maintenance break. Holidays are not modelled;
 * the feed's freshness check covers those (no ticks means the card goes stale, not "live").
 */
export function cfdMarketOpen(now: number): boolean {
  if (!fxWeek(now).open) return false;
  const local = new Date(now + tzOffsetMs(now, "America/New_York"));
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  // Sunday re-open is 6 PM New York for these CFDs, so the 5–6 PM hour is shut every day.
  return !(minutes >= 17 * 60 && minutes < 18 * 60);
}
