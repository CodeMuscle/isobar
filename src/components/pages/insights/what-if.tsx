"use client";

import { useMemo, useState } from "react";
import { LineChart, Legend } from "@/components/shell/line-chart";
import {
  Chip,
  Empty,
  Field,
  inputCls,
  Loading,
  Note,
  Page,
  PageHeader,
  Panel,
  PaperNotice,
  Toggle,
} from "@/components/shell/page";
import { useNow } from "@/hooks/use-now";
import {
  applyWhatIf,
  dailyCurve,
  NO_RULES,
  strategyName,
  summary,
  tradeDays,
  WEEKDAY_NAMES,
  type WhatIfRules,
} from "@/lib/insights";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { money, pct, plain, SampleNote, Tile, tone, useTradeSet } from "./common";

const PRESETS: { id: string; label: string; rules: Partial<WhatIfRules> }[] = [
  { id: "none", label: "As traded", rules: {} },
  { id: "late", label: "No entries from 22:30", rules: { noEntriesFrom: "22:30" } },
  { id: "london", label: "London and New York only", rules: { noEntriesBefore: "12:30", noEntriesFrom: "23:30" } },
  { id: "stop", label: "Day stop −$500", rules: { dayLossStop: 500 } },
  { id: "three", label: "3 trades a day", rules: { maxTradesPerDay: 3 } },
  { id: "tilt", label: "Stop after 2 losses", rules: { lossStreakStop: 2 } },
  { id: "cool", label: "30 min cool-down", rules: { coolDownMin: 30 } },
];

export function WhatIf() {
  const now = useNow();
  const { trades, ready, controls } = useTradeSet(now);
  const [rules, setRules] = useState<WhatIfRules>(NO_RULES);
  const set = (p: Partial<WhatIfRules>) => setRules((r) => ({ ...r, ...p }));
  const res = useMemo(() => applyWhatIf(trades, rules), [trades, rules]);
  const days = useMemo(() => tradeDays(trades), [trades]);
  const before = summary(trades);
  const after = summary(res.kept);
  const strategies = [...new Set(trades.map(strategyName))].sort();
  const reasons = [
    ...res.skipped.reduce((m, s) => m.set(s.reason, (m.get(s.reason) ?? 0) + 1), new Map<string, number>()),
  ];
  const asTraded = dailyCurve(trades, days);
  const withRules = dailyCurve(res.kept, days);
  const diff = after.pnl - before.pnl;

  if (!ready || !now)
    return (
      <Page>
        <PageHeader title="Rulebook what-if" subtitle="Your real trades, replayed under rules you switch on" />
        <Loading label="Reading the journal…" rows={4} />
      </Page>
    );

  return (
    <Page>
      <PageHeader
        title="Rulebook what-if"
        subtitle="Your real trades, replayed under rules you switch on"
        aside={controls}
      />
      <PaperNotice>
        Switch on a rule and see your closed paper trades as they would have ended with it. A rule can only take trades
        away: a trade it would have made room for was never taken, so it isn&apos;t counted. Nothing here changes your
        account or the runner.
      </PaperNotice>
      <SampleNote n={trades.length} />

      <div className="flex flex-wrap gap-2" role="group" aria-label="Start from a preset">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className="hover:bg-accent min-h-10 rounded-lg border px-3 text-[13px]"
            onClick={() => setRules({ ...NO_RULES, ...p.rules })}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-[minmax(0,340px)_minmax(0,1fr)] gap-6 @max-[980px]:grid-cols-1">
        <Panel title="The rules">
          <div className="grid gap-4 text-[13px]">
            <TimeRule
              label="No entries before (IST)"
              value={rules.noEntriesBefore}
              def="09:00"
              onChange={(v) => set({ noEntriesBefore: v })}
            />
            <TimeRule
              label="No new entries from (IST)"
              value={rules.noEntriesFrom}
              def="22:30"
              onChange={(v) => set({ noEntriesFrom: v })}
            />
            <div>
              <div className="mb-1.5">Skip weekdays</div>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAY_NAMES.slice(0, 5).map((d, i) => {
                  const on = rules.skipWeekdays.includes(i);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        set({
                          skipWeekdays: on ? rules.skipWeekdays.filter((x) => x !== i) : [...rules.skipWeekdays, i],
                        })
                      }
                      className={cn(
                        "min-h-10 min-w-12 rounded-lg border px-2",
                        on && "bg-down/12 border-down/50 text-down",
                      )}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>
            <NumRule
              label="Most trades a day"
              value={rules.maxTradesPerDay}
              def={3}
              onChange={(v) => set({ maxTradesPerDay: v })}
            />
            <NumRule
              label="Stop for the day at a booked loss of ($)"
              value={rules.dayLossStop}
              def={500}
              onChange={(v) => set({ dayLossStop: v })}
            />
            <NumRule
              label="Stop for the day at a booked profit of ($)"
              value={rules.dayProfitStop}
              def={1000}
              onChange={(v) => set({ dayProfitStop: v })}
            />
            <NumRule
              label="Stop after losses in a row"
              value={rules.lossStreakStop}
              def={2}
              onChange={(v) => set({ lossStreakStop: v })}
            />
            <NumRule
              label="Wait after a loss (minutes)"
              value={rules.coolDownMin}
              def={30}
              onChange={(v) => set({ coolDownMin: v })}
            />
            {strategies.length > 0 && (
              <div>
                <div className="mb-1.5">Strategies that run</div>
                <div className="grid gap-1">
                  {strategies.map((s) => (
                    <Toggle
                      key={s}
                      checked={!rules.skipStrategies.includes(s)}
                      onChange={(v) =>
                        set({
                          skipStrategies: v
                            ? rules.skipStrategies.filter((x) => x !== s)
                            : [...rules.skipStrategies, s],
                        })
                      }
                      label={s}
                    />
                  ))}
                </div>
              </div>
            )}
            <button
              type="button"
              className="hover:bg-accent min-h-10 justify-self-start rounded-lg border px-3"
              onClick={() => setRules(NO_RULES)}
            >
              Clear all rules
            </button>
          </div>
        </Panel>

        <div className="grid min-w-0 content-start gap-6">
          <Panel
            title="The result"
            right={
              <Chip tone={diff > 0 ? "up" : diff < 0 ? "down" : "muted"}>
                {diff === 0 ? "No change" : `${money(diff)} vs as traded`}
              </Chip>
            }
          >
            <div className="num text-[34px] leading-none font-semibold" data-testid="whatif-net">
              <span className={tone(after.pnl)}>{money(after.pnl)}</span>
            </div>
            <div className="text-muted-foreground mt-1 text-[13px]">
              vs {money(before.pnl)} as traded · {res.skipped.length} of {trades.length} trades skipped over{" "}
              {days.length} trading days
            </div>
            <div className="mt-4 grid grid-cols-6 gap-2 @max-[1100px]:grid-cols-3 @max-[480px]:grid-cols-2">
              <Tile label="Trades" value={after.trades} sub={`was ${before.trades}`} />
              <Tile
                label="Win rate"
                value={pct(after.wins, after.trades)}
                sub={`was ${pct(before.wins, before.trades)}`}
              />
              <Tile
                label="Worst day"
                value={<span className={tone(after.worstDay)}>{money(after.worstDay)}</span>}
                sub={`was ${money(before.worstDay)}`}
              />
              <Tile label="Deepest dip" value={plain(after.deepestDip)} sub={`was ${plain(before.deepestDip)}`} />
              <Tile label="Green days" value={`${after.greenDays} of ${days.length}`} sub={`was ${before.greenDays}`} />
              <Tile
                label="Per trade"
                value={<span className={tone(after.pnl)}>{after.trades ? money(after.pnl / after.trades) : "—"}</span>}
                sub={`was ${before.trades ? money(before.pnl / before.trades) : "—"}`}
              />
            </div>
            <div className="mt-5">
              {days.length >= 2 ? (
                <>
                  <LineChart
                    label="Running P&L as traded and with the rules"
                    times={days.map((d) => d / 1000)}
                    series={[
                      {
                        label: "As traded",
                        values: asTraded.map((p) => p.pnl),
                        color: "var(--color-muted-foreground)",
                        dashed: true,
                      },
                      {
                        label: "With the rules",
                        values: withRules.map((p) => p.pnl),
                        color: "var(--color-primary)",
                        width: 2,
                      },
                    ]}
                    fmt={(v) => money(v)}
                    zero
                    height={260}
                  />
                  <Legend
                    items={[
                      { label: "As traded", color: "var(--color-muted-foreground)", dashed: true },
                      { label: "With the rules", color: "var(--color-primary)" },
                    ]}
                  />
                </>
              ) : (
                <Empty>The running P&amp;L line needs trades on two or more days.</Empty>
              )}
            </div>
          </Panel>

          <Panel title="Trades the rules would have skipped">
            {res.skipped.length === 0 ? (
              <Empty>None: switch on a rule to see what it would have left out.</Empty>
            ) : (
              <>
                <div className="mb-3 flex flex-wrap gap-2 text-[13px]">
                  {reasons.map(([r, n]) => (
                    <Chip key={r} tone="muted" className="max-w-none">
                      {r}: {n}
                    </Chip>
                  ))}
                </div>
                <ul className="m-0 grid list-none gap-1 p-0 text-[13px]">
                  {res.skipped
                    .slice(-30)
                    .reverse()
                    .map(({ trade: t, reason }) => (
                      <li key={t.id} className="flex flex-wrap items-baseline gap-x-3 border-b py-2">
                        <span className="text-muted-foreground w-[150px]">
                          {formatIstDay(t.openedAt)} · {formatIstTime(t.openedAt)}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {t.side > 0 ? "Buy" : "Sell"} · {strategyName(t)}
                        </span>
                        <span className="text-muted-foreground">{reason}</span>
                        <span className={cn("num w-20 text-right", tone(t.pnl))}>{money(t.pnl)}</span>
                      </li>
                    ))}
                </ul>
                <Note>
                  Skipped trades that lost are money a rule would have saved; skipped winners are what it would have
                  cost. Saved: {plain(-res.skipped.filter((s) => s.trade.pnl < 0).reduce((a, s) => a + s.trade.pnl, 0))}
                  . Cost: {plain(res.skipped.filter((s) => s.trade.pnl > 0).reduce((a, s) => a + s.trade.pnl, 0))}.
                </Note>
              </>
            )}
          </Panel>
        </div>
      </div>
    </Page>
  );
}

function TimeRule({
  label,
  value,
  def,
  onChange,
}: {
  label: string;
  value: string | null;
  def: string;
  onChange: (v: string | null) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <Toggle checked={value !== null} onChange={(v) => onChange(v ? def : null)} label={label} />
      {value !== null && (
        <Field label="Time">
          <input type="time" className={inputCls} value={value} onChange={(e) => onChange(e.target.value || def)} />
        </Field>
      )}
    </div>
  );
}

function NumRule({
  label,
  value,
  def,
  onChange,
}: {
  label: string;
  value: number | null;
  def: number;
  onChange: (v: number | null) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <Toggle checked={value !== null} onChange={(v) => onChange(v ? def : null)} label={label} />
      {value !== null && (
        <Field label="Value">
          <input
            type="number"
            min={0}
            inputMode="decimal"
            className={inputCls}
            value={value}
            onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
          />
        </Field>
      )}
    </div>
  );
}
