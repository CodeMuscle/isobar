"use client";

import { useCallback } from "react";
import { tpLevels } from "@/lib/tp-levels";
import { deskSchema, type ClosedTrade, type Desk, type Position } from "@/lib/desk";
import { localStore } from "./use-local";

const EMPTY: Desk = { open: [], closed: [] };
const KEEP_MS = 400 * 864e5; // the journal keeps about a year of closed trades

/** Paper positions live in this browser only (localStorage); nothing is sent to the server. */
export const deskStore = localStore("isobar.desk.v1", deskSchema, EMPTY);

export function openPaper(p: Omit<Position, "id" | "openedAt"> & { openedAt?: number }): Position {
  const tps = p.tps ?? tpLevels(p.side, p.entry, p.stop, p.target) ?? undefined;
  const pos: Position = { ...p, ...(tps ? { tps } : {}), id: crypto.randomUUID(), openedAt: p.openedAt ?? Date.now() };
  deskStore.set((d) => ({ ...d, open: [...d.open, pos] }));
  return pos;
}

export function closePaper(id: string, exit: number, pnl: number, reason: ClosedTrade["reason"] = "manual") {
  let closed: ClosedTrade | null = null;
  deskStore.set((d) => {
    const p = d.open.find((x) => x.id === id);
    if (!p) return d;
    // A plan trade that took half off is recorded at its full entry size.
    closed = { ...p, lots: p.manage?.lots0 ?? p.lots, exit, pnl, closedAt: Date.now(), reason };
    const cutoff = Date.now() - KEEP_MS;
    return {
      open: d.open.filter((x) => x.id !== id),
      closed: [...d.closed.filter((c) => c.closedAt > cutoff), closed],
    };
  });
  return closed as ClosedTrade | null;
}

export function updatePaper(
  id: string,
  patch: Partial<
    Pick<Position, "stop" | "target" | "note" | "strategy" | "lots" | "manage" | "tps" | "tpHit" | "editedAt">
  >,
) {
  deskStore.set((d) => ({ ...d, open: d.open.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
}

export function addClosed(trades: ClosedTrade[]) {
  deskStore.set((d) => ({ ...d, closed: [...d.closed, ...trades].sort((a, b) => a.closedAt - b.closedAt) }));
}

export function updateClosed(id: string, patch: Partial<Pick<ClosedTrade, "note" | "strategy">>) {
  deskStore.set((d) => ({ ...d, closed: d.closed.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
}

export function removeClosed(id: string) {
  deskStore.set((d) => ({ ...d, closed: d.closed.filter((c) => c.id !== id) }));
}

export function useDesk() {
  const [desk, , ready] = deskStore.use();
  const openPosition = useCallback(
    (p: Omit<Position, "id" | "openedAt">) => void openPaper({ origin: "desk", ...p }),
    [],
  );
  const closePosition = useCallback((id: string, exit: number, pnl: number) => void closePaper(id, exit, pnl), []);
  return { desk, ready, openPosition, closePosition };
}
