import { z } from "zod";
import { manageSchema } from "./strategies/desk-plans";
import { istDayStart } from "./time";

export const positionSchema = z.object({
  id: z.string(),
  symbol: z.enum(["XAUUSD", "BTCUSD", "WTOIL", "USTEC"]),
  side: z.union([z.literal(1), z.literal(-1)]),
  lots: z.number().positive(),
  entry: z.number().positive(),
  stop: z.number().positive().nullable(),
  target: z.number().positive().nullable(),
  openedAt: z.number(),
  /** Optional context for the journal and analytics. */
  strategy: z.string().optional(),
  tf: z.string().optional(),
  note: z.string().optional(),
  origin: z.enum(["desk", "bot", "manual", "import", "sizing", "signal", "mt5", "agent", "strategy"]).optional(),
  /** A desk plan's management after entry: half off, trailing stop, time exit. */
  manage: manageSchema.optional(),
  /** TP1, TP2 and TP3 at entry, for display and alerts; the trade exits by its own target or rule. */
  tps: z.array(z.number()).length(3).optional(),
  /** How many of the TPs price has reached, so each alert is sent once. */
  tpHit: z.number().int().min(0).max(3).optional(),
  /** When the stop, target or size was last changed by hand, so the newest edit wins on every device and the server. */
  editedAt: z.number().optional(),
});
export type Position = z.infer<typeof positionSchema>;

export const closedSchema = positionSchema.extend({
  exit: z.number(),
  pnl: z.number(),
  closedAt: z.number(),
  reason: z.enum(["manual", "stop", "target", "kill", "import", "rule", "time"]).optional(),
});
export type ClosedTrade = z.infer<typeof closedSchema>;

export const deskSchema = z.object({
  open: z.array(positionSchema),
  closed: z.array(closedSchema),
});
export type Desk = z.infer<typeof deskSchema>;

export const pnl = (p: Pick<Position, "side" | "lots" | "entry">, price: number, multiplier: number) =>
  (price - p.entry) * p.side * p.lots * multiplier;

/** 0–100: how far price has travelled from stop to target. */
export function progress(p: Position, price: number): number | null {
  if (p.stop === null || p.target === null || p.target === p.stop) return null;
  return Math.max(0, Math.min(100, ((price - p.stop) / (p.target - p.stop)) * 100));
}

export const bookedToday = (closed: ClosedTrade[], now: number) => {
  const start = istDayStart(now);
  return closed.filter((c) => c.closedAt >= start).reduce((a, c) => a + c.pnl, 0);
};

/** Returns an error message, or null when stop and target sit on the right sides of entry. */
export function validateLevels(side: 1 | -1, entry: number, stop: number | null, target: number | null) {
  if (stop !== null && (side === 1 ? stop >= entry : stop <= entry))
    return side === 1 ? "Stop must be below entry for a long" : "Stop must be above entry for a short";
  if (target !== null && (side === 1 ? target <= entry : target >= entry))
    return side === 1 ? "Target must be above entry for a long" : "Target must be below entry for a short";
  return null;
}
