"use client";

import { useLive } from "@/hooks/use-history";
import { formatNumber } from "@/lib/format";
import { isUsable, STATE_LABEL } from "@/lib/freshness";
import { instrumentMeta } from "@/lib/instruments";
import type { InstrumentId } from "@/lib/types";
import { cn } from "@/lib/utils";
import { StatusChip } from "@/components/dashboard/status-chip";

/** Live price with today's change and the feed's state, for page headers. */
export function LivePrice({ id = "XAUUSD" }: { id?: InstrumentId }) {
  const { price, change, changePct, state, snap } = useLive(id);
  const meta = instrumentMeta(id);
  const up = (change ?? 0) >= 0;
  return (
    <div className="flex items-baseline gap-2.5" data-testid={`live-price-${id}`} title={snap?.source}>
      <b className={cn("num text-xl font-medium", !isUsable(state) && "text-muted-foreground")}>
        {price !== null ? formatNumber(price, meta.decimals) : "—"}
      </b>
      {change !== null && changePct !== null ? (
        <span className={cn("num text-xs", up ? "text-up" : "text-down")}>
          {up ? "+" : "−"}
          {formatNumber(Math.abs(change), meta.decimals)} ({up ? "+" : "−"}
          {Math.abs(changePct).toFixed(2)}%) <span className="text-muted-foreground">{snap?.referenceLabel}</span>
        </span>
      ) : null}
      {state !== "live" && <StatusChip state={state} label={STATE_LABEL[state]} className="self-center" />}
    </div>
  );
}
