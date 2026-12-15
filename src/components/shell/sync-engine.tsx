"use client";

import { useEffect } from "react";
import { mt5Prefs, refreshMt5 } from "@/hooks/use-mt5";
import { useOwnerKey } from "@/hooks/use-owner";
import { syncNow, syncStateStore } from "@/hooks/use-sync";

const PULL_EVERY_MS = 2 * 60_000;
const PUSH_DEBOUNCE_MS = 4_000;
const PUSH_MIN_GAP_MS = 15_000;

/**
 * Keeps this browser in step with your other devices while sync is on. One tab does the talking
 * (Web Locks); every tab records its own changes.
 */
export function SyncEngine() {
  useEffect(() => {
    let stop = () => {};
    const ac = new AbortController();
    const run = () => {
      let pushTimer: ReturnType<typeof setTimeout> | undefined;
      let lastPush = 0;
      const pull = () => {
        if (syncStateStore.get().enabled && document.visibilityState === "visible") void syncNow();
      };
      const schedulePush = () => {
        const s = syncStateStore.get();
        if (!s.enabled || s.rev <= s.pushedRev || pushTimer) return;
        const wait = Math.max(PUSH_DEBOUNCE_MS, lastPush + PUSH_MIN_GAP_MS - Date.now());
        pushTimer = setTimeout(() => {
          pushTimer = undefined;
          lastPush = Date.now();
          void syncNow({ pushOnly: true });
        }, wait);
      };
      pull();
      const every = setInterval(pull, PULL_EVERY_MS);
      const onVisible = () => document.visibilityState === "visible" && pull();
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("online", pull);
      const unsub = syncStateStore.subscribe(schedulePush);
      schedulePush();
      stop = () => {
        clearInterval(every);
        clearTimeout(pushTimer);
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("online", pull);
        unsub();
      };
    };
    if (!navigator.locks) {
      run();
    } else {
      navigator.locks
        .request("isobar-sync", { signal: ac.signal }, () => {
          run();
          return new Promise<void>((r) => ac.signal.addEventListener("abort", () => r()));
        })
        .catch(() => {});
    }
    return () => {
      ac.abort();
      stop();
    };
  }, []);
  return null;
}

/** While auto-import is on, checks MT5 for newly closed gold trades every five minutes on any page. */
export function Mt5AutoImport() {
  const [prefs] = mt5Prefs.use();
  const key = useOwnerKey();
  useEffect(() => {
    if (!prefs.autoImport || !key) return;
    const tick = () => document.visibilityState === "visible" && void refreshMt5(true);
    const first = setTimeout(tick, 5_000);
    const every = setInterval(tick, 5 * 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [prefs.autoImport, key]);
  return null;
}
