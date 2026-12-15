"use client";

import { useState } from "react";
import { Seg } from "@/components/shell/page";
import { useAccount } from "@/hooks/use-account";
import { strategyOf } from "@/lib/account";
import type { ClosedTrade } from "@/lib/desk";
import { cn } from "@/lib/utils";

export type Range = "7d" | "30d" | "all";
const DAYS: Record<Range, number> = { "7d": 7, "30d": 30, all: Infinity };

/** Closed trades narrowed by date range, symbol and strategy, with the controls to change them. */
export function usePerfFilter() {
  const { desk, settings, now, ready } = useAccount();
  const [range, setRange] = useState<Range>("30d");
  const [sym, setSym] = useState<"XAUUSD" | "all">("XAUUSD");
  const [strategy, setStrategy] = useState("all");
  const inRange = desk.closed.filter(
    (t) => now - t.closedAt <= DAYS[range] * 864e5 && (sym === "all" || t.symbol === sym),
  );
  const strategies = [...new Set(inRange.map(strategyOf))].sort();
  const trades: ClosedTrade[] = inRange.filter((t) => strategy === "all" || strategyOf(t) === strategy);

  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground text-[13px]">Showing</span>
      <Seg
        label="Range"
        value={range}
        onChange={setRange}
        options={[
          { id: "7d", label: "7 days" },
          { id: "30d", label: "30 days" },
          { id: "all", label: "All" },
        ]}
      />
      <Seg
        label="Symbol"
        value={sym}
        onChange={setSym}
        options={[
          { id: "XAUUSD", label: "Gold" },
          { id: "all", label: "All symbols" },
        ]}
      />
      <label className="sr-only" htmlFor="perf-strategy">
        Strategy
      </label>
      <select
        id="perf-strategy"
        value={strategies.includes(strategy) ? strategy : "all"}
        onChange={(e) => setStrategy(e.target.value)}
        className={cn("bg-muted h-[38px] max-w-full rounded-[10px] border-0 px-3 text-[13px] pointer-coarse:h-11")}
      >
        <option value="all">All strategies</option>
        {strategies.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </div>
  );
  return { trades, all: inRange, controls, settings, now, ready, range };
}
