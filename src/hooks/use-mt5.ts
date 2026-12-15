"use client";

import { useEffect, useSyncExternalStore } from "react";
import { z } from "zod";
import { pairDeals, type Mt5Response } from "@/lib/mt5";
import { deskStore } from "./use-desk";
import { localStore } from "./use-local";
import { errorOf, ownerFetch, readOwnerKey } from "./use-owner";

/** Your choices about the bridge. Synced between devices. */
export const mt5Prefs = localStore(
  "isobar.mt5.v1",
  z.object({
    /** Add closed gold trades from MT5 to the journal by themselves. */
    autoImport: z.boolean(),
    /** MT5 trades you deleted from the journal, so they don't come back. */
    ignored: z.array(z.string()),
  }),
  { autoImport: false, ignored: [] },
);

interface Snap {
  data: Mt5Response | null;
  error: string | null;
  at: number;
  loading: boolean;
}
let snap: Snap = { data: null, error: null, at: 0, loading: false };
const listeners = new Set<() => void>();
const emit = (patch: Partial<Snap>) => {
  snap = { ...snap, ...patch };
  listeners.forEach((l) => l());
};

let users = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const POLL_MS = 30_000;

/** Fetches the bridge state now. With deals, also imports closed gold trades if auto-import is on. */
export async function refreshMt5(withDeals = false) {
  if (!readOwnerKey()) return emit({ error: "Save the owner passphrase in Settings first", loading: false });
  emit({ loading: true });
  try {
    const res = await ownerFetch(`/api/mt5${withDeals ? "?deals=1" : ""}`);
    if (!res.ok) return emit({ error: await errorOf(res), loading: false, at: Date.now() });
    const data = (await res.json()) as Mt5Response;
    emit({
      data: withDeals ? data : { ...data, deals: snap.data?.deals },
      error: null,
      loading: false,
      at: Date.now(),
    });
    if (withDeals && mt5Prefs.get().autoImport) importMt5Trades();
  } catch {
    emit({ error: "Can't reach the app server", loading: false, at: Date.now() });
  }
}

/** Adds closed MT5 gold trades the journal doesn't have yet. Returns how many were added. */
export function importMt5Trades(): number {
  const trades = pairDeals(snap.data?.deals ?? []);
  if (!trades.length) return 0;
  const ignored = new Set(mt5Prefs.get().ignored);
  let added = 0;
  deskStore.set((d) => {
    const have = new Set(d.closed.map((c) => c.id));
    const fresh = trades.filter((t) => !have.has(t.id) && !ignored.has(t.id));
    added = fresh.length;
    return fresh.length ? { ...d, closed: [...d.closed, ...fresh].sort((a, b) => a.closedAt - b.closedAt) } : d;
  });
  return added;
}

function loop() {
  clearTimeout(timer);
  if (users <= 0) return;
  if (document.visibilityState === "visible")
    void refreshMt5(mt5Prefs.get().autoImport || snap.data?.deals !== undefined);
  timer = setTimeout(loop, POLL_MS);
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}
const get = () => snap;

/** The bridge state, polled every 30 s while a page that shows it is open. */
export function useMt5(opts: { deals?: boolean; enabled?: boolean } = {}) {
  const enabled = opts.enabled ?? true;
  const withDeals = opts.deals ?? false;
  useEffect(() => {
    if (!enabled) return;
    users++;
    if (withDeals || Date.now() - snap.at > POLL_MS) void refreshMt5(withDeals);
    timer ??= setTimeout(loop, POLL_MS);
    const onVisible = () => document.visibilityState === "visible" && Date.now() - snap.at > POLL_MS && loop();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      users--;
      document.removeEventListener("visibilitychange", onVisible);
      if (users <= 0) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
  }, [enabled, withDeals]);
  return useSyncExternalStore(subscribe, get, get);
}
