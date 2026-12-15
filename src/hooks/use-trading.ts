"use client";

import type { Position } from "@/lib/desk";
import { validateLevels } from "@/lib/desk";
import { isUsable } from "@/lib/freshness";
import { instrumentMeta } from "@/lib/instruments";
import { pnlAt } from "@/lib/account";
import type { FeedState, InstrumentSnapshot } from "@/lib/types";
import { formatNumber } from "@/lib/format";
import { logOrder, pushAlert } from "./use-account";
import { closePaper, openPaper } from "./use-desk";

export type OpenRequest = Omit<Position, "id" | "openedAt" | "entry"> & { requested?: number | null };

/** Lots for a dollar risk, rounded down to 0.01 (0 when the stop distance is zero). */
export function lotsFor(riskUsd: number, entry: number, stop: number, symbol: Position["symbol"]): number {
  const perLot = Math.abs(entry - stop) * instrumentMeta(symbol).lotMultiplier;
  return perLot > 0 ? Math.floor((riskUsd / perLot) * 100) / 100 : 0;
}

/**
 * Opens a paper trade at the live price and records it like a broker fill would be:
 * the order log, the alert center and the position list all see it.
 */
export function executeOpen(
  req: OpenRequest,
  snap: InstrumentSnapshot | undefined,
  state: FeedState,
): { ok: true; position: Position } | { ok: false; error: string } {
  const meta = instrumentMeta(req.symbol);
  const price = snap?.price ?? null;
  const reject = (error: string) => {
    logOrder({
      ticket: "—",
      symbol: req.symbol,
      side: req.side,
      kind: "open",
      lots: req.lots,
      requested: req.requested ?? price,
      fill: null,
      spread: snap?.spread ?? null,
      quoteAgeMs: null,
      status: "rejected",
      note: error,
    });
    return { ok: false as const, error };
  };
  if (price === null || !isUsable(state) || state === "closed")
    return reject("No live price: market closed or feed down");
  if (!(req.lots > 0)) return reject("Lot size must be above zero");
  const bad = validateLevels(req.side, price, req.stop, req.target);
  if (bad) return reject(bad);
  const { requested, ...rest } = req;
  const position = openPaper({ ...rest, entry: price });
  logOrder({
    ticket: position.id.slice(0, 8),
    symbol: req.symbol,
    side: req.side,
    kind: "open",
    lots: req.lots,
    requested: requested ?? price,
    fill: price,
    spread: snap?.spread ?? null,
    quoteAgeMs: snap?.updatedAt ? Math.max(0, Date.now() - snap.updatedAt) : null,
    status: "filled",
    note: req.origin === "bot" ? "Bot" : "Manual",
  });
  pushAlert(
    "entry",
    `Entry executed: ${req.side > 0 ? "BUY" : "SELL"} ${req.lots.toFixed(2)} ${req.symbol} at ${formatNumber(price, meta.decimals)}`,
  );
  return { ok: true, position };
}

export function executeClose(
  p: Position,
  snap: InstrumentSnapshot | undefined,
  reason: "manual" | "stop" | "target" | "kill",
  at?: number,
) {
  const price = at ?? snap?.price ?? null;
  if (price === null) return null;
  const pnl = pnlAt(p, price);
  const closed = closePaper(p.id, price, pnl, reason);
  if (!closed) return null;
  const meta = instrumentMeta(p.symbol);
  logOrder({
    ticket: p.id.slice(0, 8),
    symbol: p.symbol,
    side: (p.side * -1) as 1 | -1,
    kind: "close",
    lots: p.lots,
    requested: price,
    fill: price,
    spread: snap?.spread ?? null,
    quoteAgeMs: snap?.updatedAt ? Math.max(0, Date.now() - snap.updatedAt) : null,
    status: "filled",
    note:
      reason === "stop"
        ? "Stop-loss"
        : reason === "target"
          ? "Take-profit"
          : reason === "kill"
            ? "Emergency close"
            : "Manual",
  });
  const sign = pnl >= 0 ? "+" : "−";
  const money = `${sign}$${formatNumber(Math.abs(pnl), 2)}`;
  if (reason === "stop")
    pushAlert(
      "stop",
      `Stop-loss hit: ${p.symbol} ${p.lots.toFixed(2)} lot closed at ${formatNumber(price, meta.decimals)}, ${money}`,
    );
  if (reason === "target")
    pushAlert(
      "target",
      `Take-profit hit: ${p.symbol} ${p.lots.toFixed(2)} lot closed at ${formatNumber(price, meta.decimals)}, ${money}`,
    );
  return closed;
}
