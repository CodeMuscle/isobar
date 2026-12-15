"use client";

import { useSyncExternalStore } from "react";

/** The owner passphrase, kept in this browser only. (The key name predates sync; it is kept so nobody re-enters it.) */
export const OWNER_KEY_STORAGE = "isobar.alert-passphrase";

const listeners = new Set<() => void>();
export const readOwnerKey = () =>
  typeof window === "undefined" ? "" : (localStorage.getItem(OWNER_KEY_STORAGE) ?? "");
export function writeOwnerKey(v: string) {
  if (v) localStorage.setItem(OWNER_KEY_STORAGE, v);
  else localStorage.removeItem(OWNER_KEY_STORAGE);
  listeners.forEach((l) => l());
}
function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => e.key === OWNER_KEY_STORAGE && cb();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}
export const useOwnerKey = () => useSyncExternalStore(subscribe, readOwnerKey, () => "");

/** fetch() with the owner passphrase attached. */
export function ownerFetch(path: string, init: RequestInit = {}, key = readOwnerKey()) {
  const headers = new Headers(init.headers);
  headers.set("x-isobar-passphrase", key);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return fetch(path, { ...init, headers, cache: "no-store" });
}

/** Reads `{error}` from a failed response, with a fallback. */
export async function errorOf(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? `HTTP ${res.status}`;
}
