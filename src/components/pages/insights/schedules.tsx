"use client";

import { useState } from "react";
import {
  Chip,
  Empty,
  Field,
  inputCls,
  Note,
  Page,
  PageHeader,
  Panel,
  PaperNotice,
  Toggle,
} from "@/components/shell/page";
import { scheduleActive, scheduleStore, type Schedule } from "@/hooks/use-insights";
import { useNow } from "@/hooks/use-now";
import { runnerStore } from "@/hooks/use-runner";
import { WEEKDAY_NAMES } from "@/lib/insights";
import { STRATEGY_NAMES } from "@/lib/strategies";
import { cn } from "@/lib/utils";

const wallClock = () => Date.now();
const TEMPLATES: { name: string; from: string; to: string; days: number[] }[] = [
  { name: "London session", from: "12:30", to: "17:30", days: [0, 1, 2, 3, 4] },
  { name: "New York session", from: "18:00", to: "23:30", days: [0, 1, 2, 3, 4] },
  { name: "London–New York overlap", from: "18:00", to: "21:30", days: [0, 1, 2, 3, 4] },
  { name: "Asia session", from: "05:30", to: "12:30", days: [0, 1, 2, 3, 4] },
];

export function Schedules() {
  const now = useNow();
  const [s] = scheduleStore.use();
  const [runner] = runnerStore.use();
  const [draft, setDraft] = useState<Omit<Schedule, "id" | "on">>({
    name: "",
    days: [0, 1, 2, 3, 4],
    from: "12:30",
    to: "23:30",
    strategies: [],
  });
  const strategies = STRATEGY_NAMES.filter((n) => !runner.off.includes(n));
  const live = now ? s.items.filter((x) => scheduleActive(x, now)) : [];
  const allowed = new Set(live.flatMap((x) => x.strategies));
  const save = () => {
    if (!draft.strategies.length) return;
    scheduleStore.set((x) => ({
      ...x,
      items: [
        ...x.items,
        { ...draft, name: draft.name.trim() || "Schedule", id: `sc${wallClock().toString(36)}`, on: true },
      ],
    }));
    setDraft((d) => ({ ...d, name: "", strategies: [] }));
  };
  const patch = (id: string, p: Partial<Schedule>) =>
    scheduleStore.set((x) => ({ ...x, items: x.items.map((i) => (i.id === id ? { ...i, ...p } : i)) }));

  return (
    <Page>
      <PageHeader
        title="Saved setups and schedules"
        subtitle="Choose which strategies the runner may trade, and when"
        chip={s.enabled ? <Chip tone="blue">Schedules on</Chip> : <Chip tone="muted">Schedules off</Chip>}
      />
      <PaperNotice>
        With schedules off (the default) the runner trades every strategy around the clock, as before. Switch them on
        and it only takes a strategy&apos;s setup while a schedule that lists it is running; anything else is skipped
        and written to the runner log and the Signal funnel. Times are IST.
      </PaperNotice>

      <Panel title="Use schedules">
        <Toggle
          checked={s.enabled}
          onChange={(v) => scheduleStore.set((x) => ({ ...x, enabled: v }))}
          label="Only trade strategies inside a running schedule"
        />
        {s.enabled && !s.items.some((i) => i.on) && <Note>No schedule is switched on, so nothing is limited yet.</Note>}
        {s.enabled && s.items.some((i) => i.on) && now > 0 && (
          <div className="mt-3 text-[13px]" data-testid="schedule-now">
            {live.length === 0 ? (
              <span>Right now no schedule is running, so the runner takes no new setups.</span>
            ) : (
              <span>
                Running now: <b>{live.map((x) => x.name).join(", ")}</b>. May trade: {[...allowed].join(", ")}.
              </span>
            )}
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6 @max-[1000px]:grid-cols-1">
        <Panel title="New schedule">
          <div className="grid gap-3">
            <div className="flex flex-wrap gap-2">
              {TEMPLATES.map((t) => (
                <button
                  key={t.name}
                  type="button"
                  className="hover:bg-accent min-h-10 rounded-lg border px-3 text-[13px]"
                  onClick={() => setDraft((d) => ({ ...d, ...t }))}
                >
                  {t.name}
                </button>
              ))}
            </div>
            <Field label="Name">
              <input
                className={inputCls}
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                placeholder="London breakouts"
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="From (IST)">
                <input
                  type="time"
                  className={inputCls}
                  value={draft.from}
                  onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value || d.from }))}
                />
              </Field>
              <Field label="Until (IST)">
                <input
                  type="time"
                  className={inputCls}
                  value={draft.to}
                  onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value || d.to }))}
                />
              </Field>
            </div>
            <div>
              <div className="mb-1.5 text-sm">Days</div>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAY_NAMES.map((n, i) => {
                  const on = draft.days.includes(i);
                  return (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={on}
                      className={cn(
                        "min-h-10 min-w-12 rounded-lg border px-2 text-[13px]",
                        on && "bg-primary/12 border-primary/50 text-primary",
                      )}
                      onClick={() =>
                        setDraft((d) => ({ ...d, days: on ? d.days.filter((x) => x !== i) : [...d.days, i].sort() }))
                      }
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-sm">Strategies</div>
              <div className="grid gap-0.5">
                {strategies.map((n) => (
                  <Toggle
                    key={n}
                    checked={draft.strategies.includes(n)}
                    onChange={(v) =>
                      setDraft((d) => ({
                        ...d,
                        strategies: v ? [...d.strategies, n] : d.strategies.filter((x) => x !== n),
                      }))
                    }
                    label={n}
                  />
                ))}
              </div>
            </div>
            <button
              type="button"
              disabled={!draft.strategies.length}
              className="bg-primary text-primary-foreground min-h-11 rounded-lg px-4 text-sm font-medium disabled:opacity-50"
              onClick={save}
            >
              Save schedule
            </button>
          </div>
        </Panel>

        <Panel title="Saved schedules">
          {s.items.length === 0 ? (
            <Empty>None saved yet.</Empty>
          ) : (
            <ul className="m-0 grid list-none gap-3 p-0 text-[13px]">
              {s.items.map((i) => {
                const running = now > 0 && scheduleActive(i, now);
                return (
                  <li key={i.id} className="rounded-xl border p-3.5">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate font-medium">{i.name}</span>
                      {running && <Chip tone="up">Running</Chip>}
                      {!i.on && <Chip tone="muted">Off</Chip>}
                    </div>
                    <div className="text-muted-foreground mt-1">
                      {i.days.map((d) => WEEKDAY_NAMES[d]).join(" ")} · {i.from}–{i.to} IST
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {i.strategies.map((n) => (
                        <Chip key={n} tone="muted" className="max-w-[220px]">
                          {n}
                        </Chip>
                      ))}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-3">
                      <Toggle checked={i.on} onChange={(v) => patch(i.id, { on: v })} label="On" />
                      <button
                        type="button"
                        className="hover:bg-accent min-h-9 rounded-lg border px-3 text-xs"
                        onClick={() =>
                          scheduleStore.set((x) => ({ ...x, items: x.items.filter((y) => y.id !== i.id) }))
                        }
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="The week at a glance">
        <div className="overflow-x-auto">
          <div
            className="grid min-w-[640px] grid-cols-[48px_repeat(24,minmax(0,1fr))] gap-[2px] text-[10px]"
            role="img"
            aria-label="Hours of each weekday covered by a schedule"
          >
            <span />
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} className="text-muted-foreground text-center">
                {h % 3 === 0 ? String(h).padStart(2, "0") : ""}
              </span>
            ))}
            {WEEKDAY_NAMES.map((n, d) => (
              <Row key={n} name={n} d={d} items={s.items.filter((i) => i.on)} />
            ))}
          </div>
        </div>
        <Note>Shaded hours have at least one schedule running. Darker: more strategies allowed.</Note>
      </Panel>
    </Page>
  );
}

function Row({ name, d, items }: { name: string; d: number; items: Schedule[] }) {
  // A Monday 00:00 IST in epoch time, plus d days and h hours: enough to ask scheduleActive about each hour.
  const MON = Date.UTC(2026, 0, 4, 18, 30);
  return (
    <>
      <span className="font-medium">{name}</span>
      {Array.from({ length: 24 }, (_, h) => {
        const t = MON + d * 864e5 + h * 36e5;
        const n = new Set(items.filter((i) => scheduleActive(i, t)).flatMap((i) => i.strategies)).size;
        return (
          <span
            key={h}
            className="h-6 rounded-sm"
            style={{
              background: n
                ? `color-mix(in oklab, var(--color-primary) ${Math.min(85, 25 + n * 12)}%, transparent)`
                : "var(--color-muted)",
            }}
          />
        );
      })}
    </>
  );
}
