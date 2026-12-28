"use client";

import { errorOf, ownerFetch, readOwnerKey } from "./use-owner";

/**
 * The trading state "Start fresh" clears on this device: the paper account and its trades, the risk lock, signals,
 * alerts, execution records, armed setups, the copy of the server runner's view and the sync state. Settings,
 * limits, the rulebook, the runner's and bot's choices, appearance, chats, price history and the passphrase stay.
 */
export const FRESH_KEYS = [
  "isobar.desk.v1",
  "isobar.guard-state.v1",
  "isobar.signals.v1",
  "isobar.alerts.v1",
  "isobar.exec.v1",
  "isobar.armed.v1",
  "isobar.server-runner.v1",
  "isobar.sync-state.v1",
] as const;

/** Set last, so other open tabs reload rather than write their old state back. */
export const FRESH_SIGNAL = "isobar.fresh-start";

async function del(path: string): Promise<string | null> {
  const res = await ownerFetch(path, { method: "DELETE" }).catch(() => null);
  if (!res) return "Can't reach the app server";
  return res.ok ? null : errorOf(res);
}

/**
 * Clears this device's trading state and, with `server`, the server runner's trades and lock and the synced
 * copy (so no device can bring the old data back). Stops before touching this device if the server part fails.
 */
export async function startFresh(server: boolean): Promise<string | null> {
  if (server) {
    if (!readOwnerKey()) return "Save the owner passphrase first, or untick the server part";
    const a = await del("/api/runner");
    if (a) return `The server runner wasn't reset: ${a}`;
    const b = await del("/api/sync");
    if (b) return `The synced copy wasn't deleted: ${b}`;
  }
  for (const k of FRESH_KEYS) localStorage.removeItem(k);
  localStorage.setItem(FRESH_SIGNAL, String(Date.now()));
  location.reload();
  return null;
}
