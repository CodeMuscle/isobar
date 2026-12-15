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

  // Brief flash when a new price arrives.
  const [flash, setFlash] = useState(0);
  const prev = useRef<number | null>(null);
  useEffect(() => {
    if (price !== null && prev.current !== null && price !== prev.current) setFlash((f) => f + 1);
    prev.current = price;
  }, [price]);

  const ref = snap?.reference ?? null;
  const ch = price !== null && ref ? price - ref : null;
  const up = (ch ?? 0) >= 0;
  const age = snap?.updatedAt && now ? formatAge(now + clockSkewMs - snap.updatedAt) : null;

  const chipLabel = state === "live" ? "Open" : undefined;

  return (
    <div
      key={flash}
      className={cn("bg-card grid gap-px rounded-xl border px-3 py-[9px]", flash > 0 && "animate-flash")}
      data-testid={`ticker-${meta.id}`}
      title={snap?.message ?? `${snap?.source ?? ""}`}
    >
      <div className="flex items-center justify-between gap-2.5">
        <span className="truncate">
          <b className="text-[13px] font-semibold">{meta.id}</b>
          <em className="text-muted-foreground ml-1.5 text-[11px] not-italic @max-[640px]:hidden">{meta.name}</em>
        </span>
        <StatusChip state={state} label={chipLabel} className="px-1.5 py-px text-[10px]" />
      </div>
      <div
        className={cn(
          "num text-[19px] font-medium whitespace-nowrap @max-[640px]:text-[17px]",
          !usable && "text-muted-foreground",
        )}
      >
        {price !== null ? formatNumber(price, meta.decimals) : "—"}
      </div>
      <div className="num truncate text-[11px] whitespace-nowrap">
        {state === "unconfigured" || state === "disconnected" ? (
          <span className="text-muted-foreground">{snap?.message ?? "Price stream disconnected"}</span>
        ) : ch !== null && ref ? (
          <>
            <span className={up ? "text-up" : "text-down"}>
              {up ? "▲ +" : "▼ −"}
              {formatNumber(Math.abs(ch), meta.decimals)} ({up ? "+" : "−"}
              {Math.abs((ch / ref) * 100).toFixed(2)}%)
            </span>
            <span className="text-muted-foreground">
              {" "}
              {state === "stale" || state === "delayed" ? `· ${age} ago` : `· ${snap?.referenceLabel}`}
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
