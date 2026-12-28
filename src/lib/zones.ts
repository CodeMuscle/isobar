import { z } from "zod";
import type { Candle } from "./types";

/**
 * A price zone marked by hand (for example where large resting orders filled), tracked until price comes back to
 * it. Isobar can't see futures order flow, so the zones are the user's; this only measures what price did after.
 */
export const zoneSchema = z.object({
  id: z.string(),
  /** When the zone was marked, epoch ms. Tracking starts here. */
  markedAt: z.number(),
  side: z.enum(["buy", "sell"]),
  low: z.number(),
  high: z.number(),
  /** Size as the source reported it, such as 100, 200 or 500 contracts. */
  size: z.number().nonnegative(),
  note: z.string().max(200).default(""),
  /** When price first closed outside the zone on the far side; return is only counted after this. */
  leftAt: z.number().nullable().default(null),
  /** The bar in which price came back into the zone. */
  returnedAt: z.number().nullable().default(null),
  /** Bars up to here have been checked, so a later visit doesn't need them again. */
  checkedTo: z.number().default(0),
});
export type Zone = z.infer<typeof zoneSchema>;

export const zoneLogSchema = z.object({
  zones: z.array(zoneSchema),
  /** A zone that hasn't returned after this many days counts as not returned. */
  expiryDays: z.number().int().min(1).max(90).default(10),
});
export type ZoneLog = z.infer<typeof zoneLogSchema>;
export const EMPTY_ZONE_LOG: ZoneLog = { zones: [], expiryDays: 10 };

export type ZoneStatus = "waiting" | "left" | "returned" | "expired";
const DAY = 864e5;

export function zoneStatus(z: Zone, expiryDays: number, now: number): ZoneStatus {
  if (z.returnedAt !== null) return "returned";
  if (now - z.markedAt > expiryDays * DAY) return "expired";
  return z.leftAt !== null ? "left" : "waiting";
}

/**
 * Walks bars (oldest first, `time` in seconds, each `secs` long) after what was last checked. Price must first close
 * beyond the zone on its far side (above a buy zone, below a sell zone), then trade back into it. A bar still forming
 * can mark a return, but isn't counted as checked.
 */
export function trackZone(z: Zone, bars: Candle[], secs: number, now: number, expiryDays: number): Zone {
  if (z.returnedAt !== null) return z;
  const end = Math.min(now, z.markedAt + expiryDays * DAY);
  let { leftAt, checkedTo } = z;
  const from = Math.max(z.markedAt, checkedTo);
  for (const b of bars) {
    const t0 = b.time * 1000;
    const t1 = t0 + secs * 1000;
    if (t1 <= from || t0 >= end) continue;
    if (leftAt === null) {
      const out = z.side === "buy" ? b.close > z.high : b.close < z.low;
      if (out) leftAt = t1;
    } else if (t0 >= leftAt) {
      const back = z.side === "buy" ? b.low <= z.high : b.high >= z.low;
      if (back) return { ...z, leftAt, returnedAt: t0, checkedTo: t1 };
    }
    if (t1 <= now) checkedTo = Math.max(checkedTo, t1);
  }
  return { ...z, leftAt, checkedTo };
}

/** Uses daily bars for any stretch the hourly bars don't reach back to, then the hourly bars. */
export function trackAll(log: ZoneLog, h1: Candle[], d1: Candle[], now: number): ZoneLog {
  const firstH1 = h1.length ? h1[0].time * 1000 : Infinity;
  const zones = log.zones.map((z) => {
    let next = z;
    if (Math.max(z.markedAt, z.checkedTo) < firstH1 && d1.length) {
      next = trackZone(
        next,
        d1.filter((b) => b.time * 1000 < firstH1),
        86400,
        now,
        log.expiryDays,
      );
    }
    return h1.length ? trackZone(next, h1, 3600, now, log.expiryDays) : next;
  });
  const same = zones.every((z, i) => z === log.zones[i] || JSON.stringify(z) === JSON.stringify(log.zones[i]));
  return same ? log : { ...log, zones };
}

export type SizeBucket = "All" | "Under 100" | "100–199" | "200–499" | "500+";
export const sizeBucket = (n: number): Exclude<SizeBucket, "All"> =>
  n >= 500 ? "500+" : n >= 200 ? "200–499" : n >= 100 ? "100–199" : "Under 100";

export interface ZoneStats {
  bucket: SizeBucket;
  total: number;
  returned: number;
  expired: number;
  open: number;
  /** returned / (returned + expired); open zones aren't counted yet. */
  rate: number | null;
  /** Median hours from leaving the zone to coming back. */
  medianHours: number | null;
}

function stat(bucket: SizeBucket, zs: Zone[], expiryDays: number, now: number): ZoneStats {
  const st = zs.map((z) => zoneStatus(z, expiryDays, now));
  const returned = st.filter((s) => s === "returned").length;
  const expired = st.filter((s) => s === "expired").length;
  const hours = zs
    .filter((z) => z.returnedAt !== null)
    .map((z) => (z.returnedAt! - (z.leftAt ?? z.markedAt)) / 36e5)
    .sort((a, b) => a - b);
  const m = hours.length;
  const median = m ? (m % 2 ? hours[(m - 1) / 2] : (hours[m / 2 - 1] + hours[m / 2]) / 2) : null;
  return {
    bucket,
    total: zs.length,
    returned,
    expired,
    open: zs.length - returned - expired,
    rate: returned + expired ? returned / (returned + expired) : null,
    medianHours: median,
  };
}

export function zoneStats(log: ZoneLog, now: number): ZoneStats[] {
  const buckets: Exclude<SizeBucket, "All">[] = ["Under 100", "100–199", "200–499", "500+"];
  return [
    stat("All", log.zones, log.expiryDays, now),
    ...buckets
      .map((b) =>
        stat(
          b,
          log.zones.filter((z) => sizeBucket(z.size) === b),
          log.expiryDays,
          now,
        ),
      )
      .filter((s) => s.total > 0),
  ];
}
