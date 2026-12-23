"use client";

import { useState } from "react";
import { Seg } from "@/components/shell/page";
import { useAccount } from "@/hooks/use-account";
import { strategyOf } from "@/lib/account";
import type { ClosedTrade } from "@/lib/desk";
import { PLAYBOOK_NAMES, SCANNER_NAMES } from "@/lib/strategies/catalog";
import { DESK_PLAN_NAMES } from "@/lib/strategies/desk-plans";
import { cn } from "@/lib/utils";

export type Range = "7d" | "30d" | "all";
const DAYS: Record<Range, number> = { "7d": 7, "30d": 30, all: Infinity };

/**
 * Closed gold trades narrowed by date range and strategy, with the controls to change them.
 * Gold only: the performance pages follow XAUUSD, like the rest of the app below the price cards.
 * Every playbook and scanner strategy is offered, even before it has a trade; any other name on a
 * trade (Manual, or one from an imported journal) is added once it has one.
 */
export function usePerfFilter() {
  const { desk, settings, now, ready } = useAccount();
  const [range, setRange] = useState<Range>("30d");
  const [strategy, setStrategy] = useState("all");
  const gold = desk.closed.filter((t) => t.symbol === "XAUUSD");
  const inRange = gold.filter((t) => now - t.closedAt <= DAYS[range] * 864e5);
  const known = new Set<string>([...PLAYBOOK_NAMES, ...DESK_PLAN_NAMES, ...SCANNER_NAMES]);
  const other = [...new Set(gold.map(strategyOf))].filter((n) => !known.has(n)).sort();
  const groups = [
    { label: "Your playbook", names: PLAYBOOK_NAMES },
    { label: "Desk plans", names: [...DESK_PLAN_NAMES] },
    { label: "Scanner strategies", names: SCANNER_NAMES },
    { label: "Your own and imported", names: other },
  ].filter((g) => g.names.length);
  const strategies = groups.flatMap((g) => g.names);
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
        className={cn("bg-muted h-[38px] max-w-full rounded-lg border-0 px-3 text-[13px] pointer-coarse:h-11")}
      >
        <option value="all">All strategies</option>
        {groups.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.names.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
  const picked = strategies.includes(strategy) ? strategy : "all";
  return { trades, all: inRange, gold, other, controls, settings, now, ready, range, strategy: picked, setStrategy };
}
