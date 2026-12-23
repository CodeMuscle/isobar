"use client";

import { z } from "zod";
import {
  signalSchema,
  type SignalEvent,
  scheduleActive,
  scheduleBlockFor,
  scheduleSchema,
  type Schedule,
} from "@/lib/insights";
import { localStore } from "./use-local";

/* ------------------------------------------------------------------ signal log (Signal funnel) */

export { SIGNAL_OUTCOMES, type SignalEvent, type SignalOutcome } from "@/lib/insights";
export const signalStore = localStore("isobar.signals.v1", z.object({ items: z.array(signalSchema) }), {
  items: [] as SignalEvent[],
});
export function recordSignal(e: Omit<SignalEvent, "time"> & { time?: number }) {
  signalStore.set((s) => ({
    items: [{ ...e, time: e.time ?? Date.now() }, ...s.items.filter((x) => x.id !== e.id)].slice(0, 2000),
  }));
}

/* ------------------------------------------------------------------ schedules */

export const scheduleStore = localStore(
  "isobar.schedules.v1",
  z.object({ enabled: z.boolean(), items: z.array(scheduleSchema) }),
  { enabled: false, items: [] as Schedule[] },
);
/**
 * Null when the runner may trade `strategy` now; otherwise why not. With schedules switched off,
 * or none saved, everything may trade, as before.
 */
export const scheduleBlock = (strategy: string, now: number) => scheduleBlockFor(scheduleStore.get(), strategy, now);
export { scheduleActive, type Schedule };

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
