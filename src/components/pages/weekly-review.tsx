"use client";

import Link from "next/link";
import { useState } from "react";
import { z } from "zod";
import {
  Empty,
  Loading,
  Note,
  Page,
  PageHeader,
  Panel,
  PaperNotice,
  Stat,
  TableWrap,
  td,
  th,
} from "@/components/shell/page";
import { alertsStore, execStore, guardStore, settingsStore } from "@/hooks/use-account";
import { openTradeDetail } from "@/hooks/use-chats";
import { useDesk } from "@/hooks/use-desk";
import { localStore } from "@/hooks/use-local";
import { useNow } from "@/hooks/use-now";
import type { ClosedTrade } from "@/lib/desk";
import { discipline } from "@/lib/discipline";
import { groupOf } from "@/lib/drawdown";
import { formatNumber } from "@/lib/format";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { reviewWeeks, weekReview, type WeekReview } from "@/lib/week-review";

/** The owner's notes for each week, keyed by the week's Monday start. On this device only. */
const notesStore = localStore("isobar.week-notes.v1", z.record(z.string(), z.string().max(4000)), {});

const money = (v: number) => `${v < 0 ? "−" : v > 0 ? "+" : ""}$${formatNumber(Math.abs(v), 2)}`;
/** Narrow phones: slimmer cells so the table fits without scrolling. */
const pad = "@max-[480px]:px-1.5";
const tone = (v: number) => (v < 0 ? "text-down" : v > 0 ? "text-up" : "");
const navBtn =
  "hover:bg-accent grid min-h-10 min-w-10 place-items-center rounded-lg border px-3 text-sm whitespace-nowrap disabled:pointer-events-none disabled:opacity-40";

export function WeeklyReview() {
  const { desk, ready } = useDesk();
  const [settings] = settingsStore.use();
  const [exec] = execStore.use();
  const [alerts] = alertsStore.use();
  const [guard] = guardStore.use();
  const now = useNow();
  const [pick, setPick] = useState(0);

  if (!ready || !now)
    return (
      <Page>
        <PageHeader title="Weekly review" subtitle="One week at a time: results, rules, best and worst trades, notes" />
        <Loading label="Reading the journal…" rows={4} />
      </Page>
    );

  const weeks = reviewWeeks(desk.closed, now);
  const i = Math.min(pick, weeks.length - 1);
  const w = weekReview(desk.closed, settings.startBalance, weeks[i]);
  const refusals = [
    ...exec.orders
      .filter((o) => o.status === "rejected")
      .map((o) => ({ time: o.time, text: `${o.side > 0 ? "Buy" : "Sell"} ${o.symbol} refused: ${o.note}` })),
    ...alerts.items.filter((a) => a.type === "skip").map((a) => ({ time: a.time, text: a.message })),
  ];
  const rules = discipline({
    open: desk.open,
    closed: desk.closed,
    mods: exec.mods,
    refusals,
    guard,
    startBalance: settings.startBalance,
    maxTrades: settings.maxTrades,
    from: w.week,
    to: Math.min(w.end - 1, now),
  }).filter((x) => x.id !== "refused");

  return (
    <Page>
      <PageHeader
        title="Weekly review"
        subtitle="One week at a time: results, rules, best and worst trades, notes"
        aside={
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Pick the week">
            <button
              type="button"
              className={navBtn}
              aria-label="Earlier week"
              disabled={i >= weeks.length - 1}
              onClick={() => setPick(i + 1)}
            >
              ‹
            </button>
            <span
              className="num min-w-[10.5rem] text-center text-sm font-medium whitespace-nowrap"
              data-testid="week-label"
            >
              {formatIstDay(w.week)} – {formatIstDay(w.end - 1)}
            </span>
            <button
              type="button"
              className={navBtn}
              aria-label="Later week"
              disabled={i === 0}
              onClick={() => setPick(i - 1)}
            >
              ›
            </button>
            {i > 0 && (
              <button type="button" className={navBtn} onClick={() => setPick(0)}>
                This week
              </button>
            )}
          </div>
        }
      />
      <PaperNotice>
        Paper trades closed from Monday to Sunday (IST). Rule checks match the{" "}
        <Link href="/discipline" className="underline underline-offset-2">
          Discipline
        </Link>{" "}
        page, for this week only.
      </PaperNotice>

      <div className="grid grid-cols-4 gap-6 @max-[900px]:grid-cols-2 @max-[560px]:gap-3">
        <Stat
          label="Trades closed"
          value={w.trades}
          sub={w.trades ? `${w.won} won · ${Math.round((w.won / w.trades) * 100)}%` : "None this week"}
          testId="week-trades"
        />
        <Stat
          label="Net"
          value={money(w.pnl)}
          tone={w.pnl < 0 ? "down" : w.pnl > 0 ? "up" : undefined}
          sub={`${w.r >= 0 ? "+" : "−"}${Math.abs(w.r).toFixed(1)}R`}
          testId="week-net"
        />
        <Stat
          label="Balance"
          value={`$${formatNumber(w.endBalance, 2)}`}
          sub={`From $${formatNumber(w.startBalance, 2)}${w.startBalance ? ` · ${w.pnl >= 0 ? "+" : "−"}${Math.abs((w.pnl / w.startBalance) * 100).toFixed(2)}%` : ""}`}
        />
        <Stat
          label="Rules"
          value={`${rules.filter((r) => !r.off && r.count === 0).length} of ${rules.filter((r) => !r.off).length} kept`}
          tone={rules.some((r) => !r.off && r.count > 0) ? "amber" : "up"}
          sub={`${rules.reduce((a, r) => a + (r.off ? 0 : r.count), 0)} deviations`}
        />
      </div>

      <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-6 @max-[900px]:grid-cols-1">
        <Panel title="Balance through the week">
          {w.trades ? <Curve w={w} /> : <Empty>No trade closed this week.</Empty>}
        </Panel>
        <Panel title="By day">
          <ul className="m-0 grid list-none gap-2 p-0 text-[13px]" data-testid="week-days">
            {w.byDay.map((d) => {
              const max = Math.max(...w.byDay.map((x) => Math.abs(x.pnl)), 1);
              return (
                <li key={d.day} className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-2">
                  <span className="text-muted-foreground">{formatIstDay(d.day)}</span>
                  <div className="bg-muted h-2 overflow-hidden rounded-full" aria-hidden>
                    <div
                      className={cn("h-full", d.pnl < 0 ? "bg-down" : "bg-up")}
                      style={{ width: `${Math.round((Math.abs(d.pnl) / max) * 100)}%` }}
                    />
                  </div>
                  <span className={cn("num", tone(d.pnl))}>{d.trades ? `${money(d.pnl)} · ${d.trades}` : "—"}</span>
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>

      <div className="grid grid-cols-2 gap-6 @max-[900px]:grid-cols-1">
        <Panel title="Rules kept or broken">
          <ul className="m-0 grid list-none gap-3 p-0 text-[13px]" data-testid="week-rules">
            {rules.map((r) => (
              <li key={r.id}>
                <div className="flex items-baseline gap-2">
                  <span
                    aria-hidden
                    className={cn(
                      "w-4 flex-none text-center",
                      r.off ? "text-muted-foreground" : r.count ? "text-amber" : "text-up",
                    )}
                  >
                    {r.off ? "–" : r.count ? "!" : "✓"}
                  </span>
                  <span className="min-w-0 flex-1">{r.label}</span>
                  <span className={cn("num", r.off ? "text-muted-foreground" : r.count ? "text-amber" : "text-up")}>
                    {r.off ? "Not set" : r.count ? `${r.count} broken` : "Kept"}
                  </span>
                </div>
                {!r.off && r.count > 0 && (
                  <ul className="text-muted-foreground m-0 mt-1 grid list-none gap-0.5 p-0 pl-6 text-xs">
                    {r.items.slice(0, 4).map((x, k) => (
                      <li key={k}>
                        {formatIstDay(x.time)}, {formatIstTime(x.time)}: {x.text}
                      </li>
                    ))}
                    {r.items.length > 4 && <li>and {r.items.length - 4} more on the Discipline page</li>}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Best and worst trades">
          {w.trades ? (
            <div className="grid gap-4">
              <TradeList title="Best" list={w.best} empty="No winning trade." />
              <TradeList title="Worst" list={w.worst} empty="No losing trade." />
            </div>
          ) : (
            <Empty>No trade closed this week.</Empty>
          )}
        </Panel>
      </div>

      {w.byGroup.length > 0 && (
        <Panel title="By strategy or source">
          <TableWrap>
            <table className="num w-full border-collapse text-[13px]">
              <thead>
                <tr>
                  <th className={cn(th, pad)}>Strategy or source</th>
                  <th className={cn(th, pad, "text-right")}>Trades</th>
                  <th className={cn(th, pad, "text-right")}>Won</th>
                  <th className={cn(th, pad, "text-right")}>Net</th>
                </tr>
              </thead>
              <tbody>
                {w.byGroup.map((g) => (
                  <tr key={g.name}>
                    <td className={cn(td, pad, "font-sans")}>{g.name}</td>
                    <td className={cn(td, pad, "text-right")}>{g.trades}</td>
                    <td className={cn(td, pad, "text-right")}>{g.won}</td>
                    <td className={cn(td, pad, "text-right", tone(g.pnl))}>{money(g.pnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Panel>
      )}

      <WeekNotes week={w.week} />
    </Page>
  );
}

function TradeList({ title, list, empty }: { title: string; list: ClosedTrade[]; empty: string }) {
  return (
    <div>
      <h3 className="m-0 mb-1.5 text-[13px] font-medium">{title}</h3>
      {list.length ? (
        <ul className="m-0 grid list-none gap-1 p-0 text-[13px]">
          {list.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => openTradeDetail(t.id)}
                className="hover:bg-accent -mx-2 flex min-h-9 w-[calc(100%+1rem)] flex-wrap items-baseline gap-x-2 rounded-md px-2 py-1 text-left"
                aria-label={`Details of the ${t.side > 0 ? "buy" : "sell"} closed ${formatIstDay(t.closedAt)}, ${money(t.pnl)}`}
              >
                <span className={cn("num", tone(t.pnl))}>{money(t.pnl)}</span>
                <span>
                  {t.side > 0 ? "Buy" : "Sell"} {t.symbol} · {groupOf(t).name}
                </span>
                <span className="text-muted-foreground text-xs">
                  {formatIstDay(t.closedAt)}, {formatIstTime(t.closedAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground m-0 text-[13px]">{empty}</p>
      )}
    </div>
  );
}

/** The closed balance after each trade, as a step line across the week. */
function Curve({ w }: { w: WeekReview }) {
  const W = 600;
  const H = 200;
  const vals = w.curve.map((p) => p.balance);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pad = (hi - lo) * 0.1 || 1;
  const x = (t: number) => ((t - w.week) / (w.end - w.week)) * W;
  const y = (v: number) => H - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * H;
  let d = `M0 ${y(w.curve[0].balance)}`;
  for (let k = 1; k < w.curve.length; k++) d += ` H${x(w.curve[k].t)} V${y(w.curve[k].balance)}`;
  d += ` H${W}`;
  const up = w.endBalance >= w.startBalance;
  return (
    <figure className="m-0">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-48 w-full overflow-visible"
        preserveAspectRatio="none"
        role="img"
        aria-label={`Balance from $${formatNumber(w.startBalance, 2)} to $${formatNumber(w.endBalance, 2)} over ${w.trades} trades`}
      >
        {Array.from({ length: 6 }, (_, k) => (
          <line
            key={k}
            x1={((k + 1) * W) / 7}
            x2={((k + 1) * W) / 7}
            y1={0}
            y2={H}
            className="stroke-border"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <line
          x1={0}
          x2={W}
          y1={y(w.startBalance)}
          y2={y(w.startBalance)}
          className="stroke-muted-foreground/40"
          strokeDasharray="4 4"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={d}
          fill="none"
          className={up ? "stroke-up" : "stroke-down"}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <figcaption className="text-muted-foreground mt-1 flex justify-between text-xs">
        <span>Mon</span>
        <span className="num">
          High ${formatNumber(hi, 2)} · low ${formatNumber(lo, 2)}
        </span>
        <span>Sun</span>
      </figcaption>
    </figure>
  );
}

function WeekNotes({ week }: { week: number }) {
  const [notes, setNotes] = notesStore.use();
  const key = String(week);
  return (
    <Panel title="Notes for this week">
      <label htmlFor="week-notes" className="sr-only">
        Notes for this week
      </label>
      <textarea
        key={key}
        id="week-notes"
        data-testid="week-notes"
        defaultValue={notes[key] ?? ""}
        maxLength={4000}
        rows={5}
        placeholder="What went well, what to change next week, anything to remember…"
        onChange={(e) => {
          const v = e.target.value;
          setNotes((n) => {
            const next = { ...n };
            if (v.trim()) next[key] = v;
            else delete next[key];
            return next;
          });
        }}
        className="bg-background focus-visible:border-ring w-full resize-y rounded-lg border px-3 py-2.5 text-sm outline-none"
      />
      <Note>Saved on this device as you type. Each week keeps its own notes.</Note>
    </Panel>
  );
}
