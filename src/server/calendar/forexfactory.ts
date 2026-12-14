import { z } from "zod";
import type { CalendarEvent, Impact } from "@/lib/types";

/**
 * Free weekly calendar JSON published by Fair Economy (the Forex Factory export). Unofficial:
 * no SLA, no actual figures, updated roughly hourly, and it rate-limits clients that fetch it
 * too often, so the server caches it and fetches at most every few minutes.
 */
const row = z.object({
  title: z.string(),
  country: z.string(),
  date: z.string(),
  impact: z.string(),
  forecast: z.string().optional().nullable(),
  previous: z.string().optional().nullable(),
  actual: z.string().optional().nullable(),
});

const IMPACT: Record<string, Impact> = {
  high: "high",
  medium: "medium",
  low: "low",
  holiday: "holiday",
};

const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

export function parseForexFactory(body: unknown): CalendarEvent[] {
  const rows = z.array(z.unknown()).parse(body);
  const out: CalendarEvent[] = [];
  for (const r of rows) {
    const p = row.safeParse(r);
    if (!p.success) continue;
    const time = Date.parse(p.data.date);
    const impact = IMPACT[p.data.impact.toLowerCase()];
    if (Number.isNaN(time) || !impact) continue;
    out.push({
      id: `${time}-${p.data.country}-${p.data.title}`,
      time,
      currency: p.data.country.toUpperCase(),
      title: p.data.title,
      impact,
      forecast: clean(p.data.forecast),
      previous: clean(p.data.previous),
      actual: clean(p.data.actual),
    });
  }
  return out;
}
