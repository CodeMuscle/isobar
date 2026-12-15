"use client";

import { useState } from "react";
import { Seg } from "@/components/shell/page";
import { useAccount } from "@/hooks/use-account";
import { strategyOf } from "@/lib/account";
import type { ClosedTrade } from "@/lib/desk";
import { cn } from "@/lib/utils";

export type Range = "7d" | "30d" | "all";
const DAYS: Record<Range, number> = { "7d": 7, "30d": 30, all: Infinity };

/**
 * Closed gold trades narrowed by date range and strategy, with the controls to change them.
 * Gold only: the performance pages follow XAUUSD, like the rest of the app below the price cards.
 * `always` lists strategies to offer even before they have trades (the playbook setups).
 */
export function usePerfFilter(always: readonly string[] = []) {
  const { desk, settings, now, ready } = useAccount();
  const [range, setRange] = useState<Range>("30d");
  const [strategy, setStrategy] = useState("all");
  const gold = desk.closed.filter((t) => t.symbol === "XAUUSD");
  const inRange = gold.filter((t) => now - t.closedAt <= DAYS[range] * 864e5);
  const strategies = [...new Set([...always, ...inRange.map(strategyOf)])].sort();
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
  const picked = strategies.includes(strategy) ? strategy : "all";
  return { trades, all: inRange, gold, controls, settings, now, ready, range, strategy: picked, setStrategy };
}
