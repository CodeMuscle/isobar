"use client";

import { useEffect, useRef, useState } from "react";
import { useMarketStream } from "@/hooks/market-stream";
import { useNow } from "@/hooks/use-now";
import { formatNumber } from "@/lib/format";
import { effectiveState, isUsable } from "@/lib/freshness";
import type { InstrumentMeta } from "@/lib/instruments";
import { formatAge } from "@/lib/time";
import { cn } from "@/lib/utils";
import { StatusChip } from "./status-chip";

export function TickerCard({ meta }: { meta: InstrumentMeta }) {
  const { instruments, connected, clockSkewMs } = useMarketStream();
  const now = useNow();
  const snap = instruments[meta.id];
  const state = effectiveState(snap, connected, now + clockSkewMs);
  const usable = isUsable(state);
  const price = snap?.price ?? null;

  // The price flashes green when it rises and red when it falls.
  const [flash, setFlash] = useState<{ n: number; up: boolean }>({ n: 0, up: true });
  const prev = useRef<number | null>(null);
  useEffect(() => {
    const before = prev.current;
    prev.current = price;
    if (price === null || before === null || price === before) return;
    setFlash((f) => ({ n: f.n + 1, up: price > before }));
  }, [price]);

  const ref = snap?.reference ?? null;
  const ch = price !== null && ref ? price - ref : null;
  const up = (ch ?? 0) >= 0;
  const age = snap?.updatedAt && now ? formatAge(now + clockSkewMs - snap.updatedAt) : null;

  const chipLabel = state === "live" ? "Open" : undefined;

  return (
    <div
      className="bg-card shadow-card grid gap-1 rounded-xl border px-4 py-3.5 @max-[640px]:px-3 @max-[640px]:py-3"
      data-testid={`ticker-${meta.id}`}
      title={snap?.message ?? `${snap?.source ?? ""}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate">
          <b className="text-[13px] font-semibold">{meta.id}</b>
          <em className="text-muted-foreground ml-1.5 text-xs not-italic @max-[640px]:hidden">{meta.name}</em>
        </span>
        <StatusChip state={state} label={chipLabel} className="shrink-0 px-1.5 py-px text-[11px]" />
      </div>
      <div className="min-w-0">
        <span
          key={flash.n}
          className={cn(
            "num -mx-1 inline-block max-w-full truncate rounded-sm px-1 align-top text-[19px] font-medium whitespace-nowrap @max-[640px]:text-[16px]",
            !usable && "text-muted-foreground",
            flash.n > 0 && (flash.up ? "tick-up" : "tick-down"),
          )}
        >
          {price !== null ? formatNumber(price, meta.decimals) : "—"}
        </span>
      </div>
      <div className="num truncate text-xs whitespace-nowrap @max-[640px]:whitespace-normal">
        {state === "unconfigured" || state === "disconnected" ? (
          <span className="text-muted-foreground">{snap?.message ?? "Price stream disconnected"}</span>
        ) : ch !== null && ref ? (
          <>
            <span className={up ? "text-up" : "text-down"}>
              {up ? "▲ +" : "▼ −"}
              {formatNumber(Math.abs(ch), meta.decimals)} ({up ? "+" : "−"}
              {Math.abs((ch / ref) * 100).toFixed(2)}%)
            </span>
            <span className="text-muted-foreground @max-[640px]:block">
              <span className="@max-[640px]:hidden"> · </span>
              {state === "stale" || state === "delayed" ? `${age} ago` : snap?.referenceLabel}
            </span>
          </>
        ) : (
          <span className="text-muted-foreground">
            {state === "connecting" ? "Waiting for first price" : age ? `Updated ${age} ago` : "No change data"}
          </span>
        )}
      </div>
    </div>
  );
}
