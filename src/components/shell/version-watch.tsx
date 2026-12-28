"use client";

import { useEffect, useState } from "react";
import { FRESH_SIGNAL } from "@/hooks/use-start-fresh";

const MINE = process.env.NEXT_PUBLIC_BUILD_ID ?? null;
const CHECK_MS = 2 * 60_000;

/**
 * A tab keeps running the code it loaded, so after a deployment it can show old behaviour until reloaded. This
 * asks the server for its build every two minutes and whenever the tab comes back into view. A tab out of view
 * reloads itself at once; one in view offers a reload, so nothing being typed is lost.
 */
export function VersionWatch() {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (!MINE) return;
    let found = false;
    const check = async () => {
      if (!found) {
        const res = await fetch("/api/version", { cache: "no-store" }).catch(() => null);
        const v = res?.ok ? ((await res.json().catch(() => null)) as { build?: string | null } | null) : null;
        if (v?.build && v.build !== MINE) {
          found = true;
          setStale(true);
        }
      }
      if (found && document.visibilityState === "hidden") location.reload();
    };
    const t = setInterval(() => void check(), CHECK_MS);
    const onVis = () => void check();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  // Another tab cleared this device's data ("Start fresh"): reload before this one writes its old state back.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === FRESH_SIGNAL && location.reload();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  if (!stale) return null;
  return (
    <div
      role="status"
      className="bg-card fixed inset-x-3 top-[4.5rem] z-50 mx-auto flex max-w-md flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm shadow-lg"
      data-testid="version-watch"
    >
      <span>A new version of Isobar is live.</span>
      <button
        type="button"
        className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium"
        onClick={() => location.reload()}
      >
        Reload
      </button>
    </div>
  );
}
