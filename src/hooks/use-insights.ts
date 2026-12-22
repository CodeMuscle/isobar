"use client";

import { z } from "zod";
import { istFields } from "@/lib/time";
import { localStore } from "./use-local";

/* ------------------------------------------------------------------ signal log (Signal funnel) */

export const SIGNAL_OUTCOMES = ["opened", "skipped", "blocked", "refused", "missed"] as const;
export type SignalOutcome = (typeof SIGNAL_OUTCOMES)[number];
const signalSchema = z.object({
  id: z.string(),
  time: z.number(),
  strategy: z.string(),
  side: z.enum(["buy", "sell"]),
  outcome: z.enum(SIGNAL_OUTCOMES),
  note: z.string(),
  /** The paper position it opened, to follow it to its close. */
  position: z.string().optional(),
});
export type SignalEvent = z.infer<typeof signalSchema>;
export const signalStore = localStore("isobar.signals.v1", z.object({ items: z.array(signalSchema) }), {
  items: [] as SignalEvent[],
});
export function recordSignal(e: Omit<SignalEvent, "time"> & { time?: number }) {
  signalStore.set((s) => ({
    items: [{ ...e, time: e.time ?? Date.now() }, ...s.items.filter((x) => x.id !== e.id)].slice(0, 2000),
  }));
}

/* ------------------------------------------------------------------ schedules */

const scheduleSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Monday = 0 … Sunday = 6 (IST). */
  days: z.array(z.number().int().min(0).max(6)),
  /** "HH:MM" IST; `to` before `from` runs past midnight. */
  from: z.string(),
  to: z.string(),
  strategies: z.array(z.string()),
  on: z.boolean(),
});
export type Schedule = z.infer<typeof scheduleSchema>;
export const scheduleStore = localStore(
  "isobar.schedules.v1",
  z.object({ enabled: z.boolean(), items: z.array(scheduleSchema) }),
  { enabled: false, items: [] as Schedule[] },
);
const mins = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};
/** Whether a schedule is running at `now`. */
export function scheduleActive(s: Schedule, now: number) {
  if (!s.on) return false;
  const d = istFields(now);
  const wd = (d.getUTCDay() + 6) % 7;
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  const from = mins(s.from);
  const to = mins(s.to);
  if (from <= to) return s.days.includes(wd) && m >= from && m < to;
  // Past midnight: the part after midnight belongs to the previous day's schedule.
  return (s.days.includes(wd) && m >= from) || (s.days.includes((wd + 6) % 7) && m < to);
}
/**
 * Null when the runner may trade `strategy` now; otherwise why not. With schedules switched off,
 * or none saved, everything may trade, as before.
 */
export function scheduleBlock(strategy: string, now: number): string | null {
  const s = scheduleStore.get();
  if (!s.enabled || !s.items.some((x) => x.on)) return null;
  const live = s.items.filter((x) => scheduleActive(x, now));
  if (!live.length) return "No schedule is running now";
  return live.some((x) => x.strategies.includes(strategy)) ? null : "Not in the schedule running now";
}

/* ------------------------------------------------------------------ chart desk orders */

const armedSchema = z.object({
  id: z.string(),
  side: z.union([z.literal(1), z.literal(-1)]),
  entry: z.number().positive(),
  stop: z.number().positive(),
  target: z.number().positive(),
  /** Fires when a closed 5M candle closes at or beyond the entry on this side. */
  when: z.enum(["above", "below"]),
  createdAt: z.number(),
  status: z.enum(["armed", "filled", "cancelled", "refused"]),
  note: z.string().optional(),
  doneAt: z.number().optional(),
  /** The last 5M bar checked, so each bar is judged once. */
  lastBar: z.number().optional(),
});
export type ArmedOrder = z.infer<typeof armedSchema>;
export const armedStore = localStore("isobar.armed.v1", z.object({ items: z.array(armedSchema) }), {
  items: [] as ArmedOrder[],
});

/* ------------------------------------------------------------------ pinned pages */

export const pinStore = localStore("isobar.pins.v1", z.object({ pins: z.array(z.string()) }), { pins: [] as string[] });
