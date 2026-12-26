"use client";

import { Chip, Note, Panel, Seg } from "@/components/shell/page";
import { useNow } from "@/hooks/use-now";
import { bars4hStore, planRulesOf, runnerStore } from "@/hooks/use-runner";
import {
  BACKTEST_PLAN_NAMES,
  DESK_PLAN_NAMES,
  DESK_PLAN_TEXT,
  type PlanRules,
  TREND_EMA_BARS,
  TREND_PULLBACK,
} from "@/lib/strategies/desk-plans";

type Choice<K extends keyof PlanRules> = { key: K; label: string; options: { v: PlanRules[K]; label: string }[] };

const CHOICES: [
  Choice<"riskPct">,
  Choice<"lossesPerDay">,
  Choice<"newsMinutes">,
  Choice<"londonTarget">,
  Choice<"wideRange">,
] = [
  {
    key: "riskPct",
    label: "Risk per trade",
    options: [
      { v: 0.5, label: "0.5%" },
      { v: 0.75, label: "0.75%" },
      { v: 1, label: "1%" },
    ],
  },
  {
    key: "lossesPerDay",
    label: "Stop for the day after",
    options: [
      { v: 1, label: "1 loss" },
      { v: 2, label: "2 losses" },
      { v: 3, label: "3 losses" },
    ],
  },
  {
    key: "newsMinutes",
    label: "Stay out either side of US CPI, NFP, FOMC",
    options: [
      { v: 0, label: "Off" },
      { v: 15, label: "15 min" },
      { v: 30, label: "30 min" },
      { v: 60, label: "60 min" },
    ],
  },
  {
    key: "londonTarget",
    label: "London breakout target",
    options: [
      { v: 1, label: "1× range" },
      { v: 1.25, label: "1.25×" },
      { v: 1.5, label: "1.5×" },
    ],
  },
  {
    key: "wideRange",
    label: "Skip a London day when the Asian range is over",
    options: [
      { v: 0.5, label: "50% of ATR" },
      { v: 0.6, label: "60%" },
      { v: 0.75, label: "75%" },
      { v: 1, label: "100%" },
    ],
  },
];

/** The desk plans' shared rules, each one visible and changeable, and where each plan stands. */
export function DeskPlansPanel() {
  const [runner, setRunner] = runnerStore.use();
  const [h4] = bars4hStore.use();
  const now = useNow();
  const rules = planRulesOf(runner);
  const set = <K extends keyof PlanRules>(key: K, v: PlanRules[K]) =>
    setRunner((r) => ({ ...r, plans: { ...planRulesOf(r), [key]: v } }));
  // Closed 4H bars kept on this device; the server keeps its own copy.
  const closed4h = now ? h4.filter((k) => (k.time + 14_400) * 1000 <= now).length : h4.length;
  const need = TREND_EMA_BARS + 1;

  return (
    <Panel title="Desk plans" right={<Chip>Sized by risk</Chip>}>
      <ul className="m-0 grid list-none gap-3 p-0">
        {DESK_PLAN_NAMES.map((n) => (
          <li key={n} className="grid gap-0.5 text-[13px]">
            <span className="flex flex-wrap items-center gap-2 font-medium">
              <span>{n}</span>
              {runner.off.includes(n) && <Chip>Off</Chip>}
              {n === TREND_PULLBACK &&
                (closed4h < need ? (
                  <Chip tone="amber" title="The 4H 200 EMA needs 201 closed 4H bars">
                    4H history {closed4h} of {need}
                  </Chip>
                ) : (
                  <Chip tone="up">4H history ready</Chip>
                ))}
            </span>
            <span className="text-muted-foreground">{DESK_PLAN_TEXT[n]}</span>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground mt-3 mb-0 text-[13px]" data-testid="backtest-only-plans">
        Backtest only, not traded by the runner: {BACKTEST_PLAN_NAMES.join(" and ")}. Test them on the Backtest page
        with imported 15M or 1H history first.
      </p>
      <div className="mt-4 grid gap-3">
        {CHOICES.map((c) => (
          <div key={c.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
            <span className="min-w-0">{c.label}</span>
            <Seg
              label={c.label}
              value={String(rules[c.key])}
              options={c.options.map((o) => ({ id: String(o.v), label: o.label }))}
              onChange={(v) => set(c.key, Number(v))}
            />
          </div>
        ))}
      </div>
      <Note>
        These rules apply to the desk plans only; the scanner and playbook strategies keep 0.50 lot and their three-loss
        rule. The trend pullback takes half off at 2R, moves the stop to entry and trails the rest 1.5 ATR behind; the
        London breakout closes anything still open at the New York close; the daily swing trails 2× ATR; the Turtle
        moves its stop to the 20-day low or high each day. The feed serves about 180 4H bars, so the trend pullback
        waits until 201 have closed: the runner keeps every 4H bar it sees until then. Calendar times come from this
        week&apos;s Forex Factory feed.
      </Note>
    </Panel>
  );
}
