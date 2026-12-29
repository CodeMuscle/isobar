"use client";

import { pnlAt } from "@/lib/account";
import { validateLevels, type ClosedTrade, type Position } from "@/lib/desk";
import { formatNumber } from "@/lib/format";
import { instrumentMeta } from "@/lib/instruments";
import { halfLots } from "@/lib/trade-view";
import type { InstrumentSnapshot } from "@/lib/types";
import { logMod, logOrder, pushAlert } from "./use-account";
import { addClosed, deskStore, updatePaper } from "./use-desk";

type Result = { ok: true } | { ok: false; error: string };

const live = (id: string) => deskStore.get().open.find((x) => x.id === id) ?? null;

/**
 * Moves a trade's stop-loss and take-profit by hand. Checked against the live price (a long's stop below it and
 * target above it), logged, and stamped so the change reaches the server runner and other devices.
 */
export function editLevels(id: string, stop: number | null, target: number | null, price: number | null): Result {
  const p = live(id);
  if (!p) return { ok: false, error: "This trade is already closed." };
  if ((stop !== null && !(stop > 0)) || (target !== null && !(target > 0)))
    return { ok: false, error: "Enter a price above zero." };
  const bad = price !== null ? validateLevels(p.side, price, stop, target) : null;
  if (bad) return { ok: false, error: `${bad} (the price now).` };
  const ticket = p.id.slice(0, 8);
  if (stop === p.stop && target === p.target) return { ok: true };
  if (stop !== p.stop) logMod({ ticket, symbol: p.symbol, change: "Stop-loss", from: p.stop, to: stop });
  if (target !== p.target) logMod({ ticket, symbol: p.symbol, change: "Take-profit", from: p.target, to: target });
  updatePaper(id, { stop, target, editedAt: Date.now() });
  return { ok: true };
}

/** The stop to the entry price, once the trade is in profit. */
export function stopToBreakEven(id: string, price: number | null): Result {
  const p = live(id);
  if (!p) return { ok: false, error: "This trade is already closed." };
  if (price === null || (price - p.entry) * p.side <= 0)
    return { ok: false, error: "Only once the trade is in profit." };
  return editLevels(id, p.entry, p.target, price);
}

/**
 * Closes half the trade at the live price. The half closed is booked as its own closed trade with the same
 * strategy; the rest stays open with its stop and target.
 */
export function closeHalf(id: string, snap: InstrumentSnapshot | undefined): Result {
  const p = live(id);
  if (!p) return { ok: false, error: "This trade is already closed." };
  const price = snap?.price ?? null;
  if (price === null) return { ok: false, error: "No live price to close at." };
  const part = halfLots(p.lots);
  if (part === null) return { ok: false, error: "Too small to split: close it instead." };
  const now = Date.now();
  const pnl = pnlAt({ ...p, lots: part }, price);
  const rest = Math.round((p.lots - part) * 100) / 100;
  const closed: ClosedTrade = {
    ...p,
    id: `${p.id}~${now.toString(36)}`,
    lots: part,
    exit: price,
    pnl,
    closedAt: now,
    reason: "manual",
    note: `Half of ${p.id.slice(0, 8)} closed by hand`,
    manage: undefined,
    editedAt: undefined,
  };
  addClosed([closed]);
  updatePaper(id, {
    lots: rest,
    editedAt: now,
    ...(p.manage ? { manage: { ...p.manage, lots0: Math.max(rest, p.manage.lots0 - part) } } : {}),
  });
  const d = instrumentMeta(p.symbol).decimals;
  logOrder({
    ticket: p.id.slice(0, 8),
    symbol: p.symbol,
    side: (p.side * -1) as 1 | -1,
    kind: "close",
    lots: part,
    requested: price,
    fill: price,
    spread: snap?.spread ?? null,
    quoteAgeMs: snap?.updatedAt ? Math.max(0, now - snap.updatedAt) : null,
    status: "filled",
    note: "Half closed by hand",
  });
  pushAlert(
    "manage",
    `${p.strategy ?? p.symbol}: half (${part.toFixed(2)} lot) closed at ${formatNumber(price, d)}, ${pnl >= 0 ? "+" : "−"}$${formatNumber(Math.abs(pnl), 2)}. ${rest.toFixed(2)} lot stays open.`,
  );
  return { ok: true };
}

export type { Position };
