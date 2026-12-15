"use client";

import { z } from "zod";
import {
  capTombs,
  DESK_KEY,
  deriveSyncKey,
  mergeSnapshots,
  removedTradeIds,
  seal,
  SYNCED_KEYS,
  SyncDecryptError,
  unseal,
  type Snapshot,
} from "@/lib/sync";
import { localStore, onLocalChange, registeredStore } from "./use-local";
import { errorOf, ownerFetch, readOwnerKey } from "./use-owner";

/** This browser's sync bookkeeping. Never synced itself. */
export const syncStateStore = localStore(
  "isobar.sync-state.v1",
  z.object({
    enabled: z.boolean(),
    /** Server version this browser last merged. */
    version: z.number(),
    /** When each store last changed in this browser (or the time it came with from another device). */
    stamps: z.record(z.string(), z.number()),
    tombs: z.array(z.string()),
    /** Bumped on every local change; pushedRev catches up when the server has them. */
    rev: z.number(),
    pushedRev: z.number(),
    lastPullAt: z.number(),
    lastPushAt: z.number(),
    error: z.string().nullable(),
    /** The server copy was sealed with another passphrase. */
    locked: z.boolean().default(false),
  }),
  {
    enabled: false,
    version: 0,
    stamps: {},
    tombs: [],
    rev: 0,
    pushedRev: 0,
    lastPullAt: 0,
    lastPushAt: 0,
    error: null,
    locked: false,
  },
);

const SYNCED = new Set<string>(SYNCED_KEYS);

// Every tab stamps its own changes; the tab that runs the engine pushes them.
if (typeof window !== "undefined")
  onLocalChange((key, prev, next) => {
    if (!SYNCED.has(key) || !syncStateStore.get().enabled) return;
    const now = Date.now();
    const gone = key === DESK_KEY ? removedTradeIds(prev, next, now) : [];
    syncStateStore.set((s) => ({
      ...s,
      stamps: { ...s.stamps, [key]: now },
      tombs: gone.length ? capTombs([...s.tombs, ...gone]) : s.tombs,
      rev: s.rev + 1,
    }));
  });

let keyCache: { pass: string; key: Promise<CryptoKey> } | null = null;
const cryptoKey = (pass: string) => {
  if (keyCache?.pass !== pass) keyCache = { pass, key: deriveSyncKey(pass) };
  return keyCache.key;
};

function localSnapshot(): Snapshot {
  const st = syncStateStore.get();
  const stores: Snapshot["stores"] = {};
  for (const k of SYNCED_KEYS) {
    const raw = localStorage.getItem(k);
    if (raw === null) continue;
    try {
      stores[k] = { at: st.stamps[k] ?? 0, value: JSON.parse(raw) };
    } catch {
      // unreadable local value: leave it out
    }
  }
  return { v: 1, stores, tombs: st.tombs };
}

function applyRemote(values: Record<string, unknown>) {
  for (const [k, v] of Object.entries(values)) {
    if (!SYNCED.has(k)) continue;
    const store = registeredStore(k);
    if (store) store.setFromSync(v);
    else localStorage.setItem(k, JSON.stringify(v)); // its page isn't open; the store reads this when it loads
  }
}

const fail = (error: string, locked = false) => syncStateStore.set((s) => ({ ...s, error, locked }));

async function pullOnce(pass: string): Promise<"ok" | "push" | "error"> {
  const st = syncStateStore.get();
  let res: Response;
  try {
    res = await ownerFetch(`/api/sync?since=${st.version}`, {}, pass);
  } catch {
    fail("Can't reach the app server");
    return "error";
  }
  if (!res.ok) {
    fail(await errorOf(res));
    return "error";
  }
  const body = (await res.json()) as { version: number; changed: boolean; data?: string | null };
  if (!body.changed) {
    syncStateStore.set((s) => ({ ...s, lastPullAt: Date.now(), error: null, locked: false }));
    return st.rev > st.pushedRev ? "push" : "ok";
  }
  let remote: Snapshot | null = null;
  try {
    remote = body.data ? await unseal(await cryptoKey(pass), body.data) : null;
  } catch (e) {
    fail(e instanceof SyncDecryptError ? e.message : "Couldn't read the synced data", true);
    return "error";
  }
  const { merged, apply, needPush } = mergeSnapshots(localSnapshot(), remote, Date.now());
  applyRemote(apply);
  syncStateStore.set((s) => ({
    ...s,
    version: body.version,
    stamps: { ...s.stamps, ...Object.fromEntries(Object.entries(merged.stores).map(([k, v]) => [k, v.at])) },
    tombs: merged.tombs,
    rev: needPush ? s.rev + 1 : s.rev,
    lastPullAt: Date.now(),
    error: null,
    locked: false,
  }));
  return needPush || syncStateStore.get().rev > syncStateStore.get().pushedRev ? "push" : "ok";
}

async function pushOnce(pass: string, force = false): Promise<"ok" | "conflict" | "error"> {
  const st = syncStateStore.get();
  const rev = st.rev;
  let base = st.version;
  if (force) {
    // Take the server's current version so this copy replaces whatever is there.
    const r = await ownerFetch(`/api/sync?since=-2`, {}, pass).catch(() => null);
    if (!r?.ok) {
      fail(r ? await errorOf(r) : "Can't reach the app server");
      return "error";
    }
    base = ((await r.json()) as { version: number }).version;
  }
  let res: Response;
  try {
    const data = await seal(await cryptoKey(pass), localSnapshot());
    res = await ownerFetch("/api/sync", { method: "PUT", body: JSON.stringify({ base, data }) }, pass);
  } catch {
    fail("Can't reach the app server");
    return "error";
  }
  if (res.status === 409) return "conflict";
  if (!res.ok) {
    fail(await errorOf(res));
    return "error";
  }
  const { version } = (await res.json()) as { version: number };
  syncStateStore.set((s) => ({
    ...s,
    version,
    pushedRev: Math.max(s.pushedRev, rev),
    lastPushAt: Date.now(),
    error: null,
    locked: false,
  }));
  return "ok";
}

let running: Promise<void> | null = null;

/** Pull, merge, and push if this browser has anything new. Safe to call from any tab. */
export function syncNow(opts: { pushOnly?: boolean } = {}): Promise<void> {
  running ??= (async () => {
    const pass = readOwnerKey();
    if (!syncStateStore.get().enabled) return;
    if (!pass) return fail("Save the owner passphrase first");
    let next = opts.pushOnly ? "push" : await pullOnce(pass);
    for (let i = 0; next === "push" && i < 3; i++) {
      const r = await pushOnce(pass);
      next = r === "conflict" ? await pullOnce(pass) : "ok";
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Turns sync on in this browser. Data already here counts as older than the server copy. */
export function enableSync() {
  const stamps: Record<string, number> = {};
  for (const k of SYNCED_KEYS) if (localStorage.getItem(k) !== null) stamps[k] = 1;
  syncStateStore.set((s) => ({ ...s, enabled: true, version: 0, stamps, rev: s.rev + 1, error: null }));
  return syncNow();
}

export function disableSync() {
  syncStateStore.set((s) => ({ ...s, enabled: false, error: null, locked: false }));
}

/** Overwrites the server copy with this browser's data (for a changed passphrase). */
export async function replaceServerCopy() {
  const pass = readOwnerKey();
  if (!pass) return fail("Save the owner passphrase first");
  await pushOnce(pass, true);
}

/** Deletes the server copy and turns sync off here. Other browsers keep their data. */
export async function deleteServerCopy(): Promise<string | null> {
  const res = await ownerFetch("/api/sync", { method: "DELETE" }).catch(() => null);
  if (!res?.ok) return res ? errorOf(res) : "Can't reach the app server";
  syncStateStore.set((s) => ({ ...s, enabled: false, version: 0, error: null, locked: false }));
  return null;
}
