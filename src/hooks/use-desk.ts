"use client";

import { useCallback, useSyncExternalStore } from "react";
import { deskSchema, type Desk, type Position } from "@/lib/desk";

const KEY = "market-weather.desk.v1";
const EMPTY: Desk = { open: [], closed: [] };
const listeners = new Set<() => void>();

let cacheRaw: string | null | undefined;
let cacheDesk: Desk = EMPTY;

function read(): Desk {
  const raw = localStorage.getItem(KEY);
  if (raw !== cacheRaw) {
    cacheRaw = raw;
    try {
      const parsed = deskSchema.safeParse(JSON.parse(raw ?? "null"));
      cacheDesk = parsed.success ? parsed.data : EMPTY;
    } catch {
      cacheDesk = EMPTY;
    }
  }
  return cacheDesk;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => e.key === KEY && cb(); // other tabs
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

function write(fn: (d: Desk) => Desk) {
  const next = fn(read());
  const cutoff = Date.now() - 30 * 864e5; // keep 30 days of history
  next.closed = next.closed.filter((c) => c.closedAt > cutoff);
  localStorage.setItem(KEY, JSON.stringify(next));
  listeners.forEach((l) => l());
}

/** Paper positions live in this browser only (localStorage); nothing is sent to the server. */
export function useDesk() {
  const desk = useSyncExternalStore(subscribe, read, () => null);

  const openPosition = useCallback(
    (p: Omit<Position, "id" | "openedAt">) =>
      write((d) => ({
        ...d,
        open: [...d.open, { ...p, id: crypto.randomUUID(), openedAt: Date.now() }],
      })),
    [],
  );

  const closePosition = useCallback(
    (id: string, exit: number, pnl: number) =>
      write((d) => {
        const p = d.open.find((x) => x.id === id);
        if (!p) return d;
        return {
          open: d.open.filter((x) => x.id !== id),
          closed: [...d.closed, { ...p, exit, pnl, closedAt: Date.now() }],
        };
      }),
    [],
  );

  return {
    desk: desk ?? EMPTY,
    ready: desk !== null,
    openPosition,
    closePosition,
  };
}
