"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { z } from "zod";

export interface LocalStore<T> {
  get: () => T;
  set: (fn: T | ((prev: T) => T)) => void;
  use: () => [T, (fn: T | ((prev: T) => T)) => void, boolean];
  /** Listen for changes from this tab and others. */
  subscribe: (cb: () => void) => () => void;
}

/**
 * A typed value kept in localStorage and shared live between components and tabs.
 * Bad or missing data falls back to the default rather than throwing.
 */
export function localStore<S extends z.ZodType>(key: string, schema: S, fallback: z.infer<S>): LocalStore<z.infer<S>> {
  type T = z.infer<S>;
  const listeners = new Set<() => void>();
  let cacheRaw: string | null | undefined;
  let cache: T = fallback;

  const get = (): T => {
    if (typeof window === "undefined") return fallback;
    const raw = localStorage.getItem(key);
    if (raw !== cacheRaw) {
      cacheRaw = raw;
      try {
        const p = schema.safeParse(JSON.parse(raw ?? "null"));
        cache = p.success ? (p.data as T) : fallback;
      } catch {
        cache = fallback;
      }
    }
    return cache;
  };
  const set = (fn: T | ((prev: T) => T)) => {
    const next = typeof fn === "function" ? (fn as (p: T) => T)(get()) : fn;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // storage full or blocked: keep the value for this page view
      cacheRaw = undefined;
      cache = next;
    }
    listeners.forEach((l) => l());
  };
  const subscribe = (cb: () => void) => {
    listeners.add(cb);
    const onStorage = (e: StorageEvent) => e.key === key && cb();
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(cb);
      window.removeEventListener("storage", onStorage);
    };
  };
  const serverSnap = () => fallback;
  const readySnap = () => true;
  const notReady = () => false;
  const noop = () => () => {};
  return {
    get,
    set,
    subscribe,
    use: function useStore() {
      const v = useSyncExternalStore(subscribe, get, serverSnap);
      const ready = useSyncExternalStore(noop, readySnap, notReady);
      const setter = useCallback((fn: T | ((prev: T) => T)) => set(fn), []);
      return [v, setter, ready];
    },
  };
}
