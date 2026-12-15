"use client";

import { useMemo, useState } from "react";
import {
  Chip,
  Empty,
  ErrorNote,
  Loading,
  Note,
  Page,
  PageHeader,
  Panel,
  Seg,
  Stat,
  StatGrid,
  TableWrap,
  td,
  th,
} from "@/components/shell/page";
import { StatusChip } from "@/components/dashboard/status-chip";
import { Legend, LineChart } from "@/components/shell/line-chart";
import { useHistory, useLive, useMarkets } from "@/hooks/use-history";
import { alignDaily, corrLabel, diffs, pctChanges, pearson } from "@/lib/analysis";
import { formatNumber } from "@/lib/format";
import type { ContextMarket, MarketId } from "@/lib/types";
import { cn } from "@/lib/utils";

const ORDER: MarketId[] = ["DXY", "US10Y", "US2Y", "XAGUSD", "US500"];
const SHORT: Record<MarketId, string> = {
  DXY: "DXY",
  US10Y: "US10Y",
  US2Y: "US2Y",
  XAGUSD: "Silver",
  US500: "S&P 500",
};
const PAIR: Record<MarketId, string> = {
  DXY: "DXY",
  US10Y: "US 10-year yield",
  US2Y: "US 2-year yield",
  XAGUSD: "Silver (XAGUSD)",
  US500: "S&P 500",
};
const isYield = (id: MarketId) => id === "US10Y" || id === "US2Y";
const r2 = (r: number | null) => (r === null ? "—" : `${r >= 0 ? "+" : "−"}${Math.abs(r).toFixed(2)}`);
const tail = <T,>(a: T[], n: number, skip = 0) => a.slice(Math.max(0, a.length - n - skip), a.length - skip);

interface Row {
  m: ContextMarket;
  today: number | null;
  todayText: string;
  r20: number | null;
  r50: number | null;
  r100: number | null;
  r20ago: number | null;
  roll20: (number | null)[];
  roll50: (number | null)[];
  t: number[];
}

function rolling(a: number[], b: number[], n: number, count: number) {
  const out: (number | null)[] = [];
  for (let i = a.length - count; i < a.length; i++)
    out.push(i + 1 >= n ? pearson(a.slice(i + 1 - n, i + 1), b.slice(i + 1 - n, i + 1)) : null);
  return out;
}

export function Correlations() {
  const mk = useMarkets();
  const gold = useHistory("XAUUSD", "1d", false);
  const g = useLive("XAUUSD");
  const [pick, setPick] = useState<MarketId>("DXY");
  const [changes, setChanges] = useState<string[] | null>(null);

  const rows = useMemo(() => {
    if (!mk.data || gold.candles.length < 30) return [];
    const out: Row[] = [];
    for (const id of ORDER) {
      const m = mk.data.markets.find((x) => x.id === id);
      if (!m || m.daily.length < 30) continue;
      const al = alignDaily(gold.candles, m.daily);
      const ga = pctChanges(al.a);
      const mb = isYield(id) ? diffs(al.b) : pctChanges(al.b);
      const today =
        m.price != null && m.reference
          ? isYield(id)
            ? (m.price - m.reference) * 100
            : ((m.price - m.reference) / m.reference) * 100
          : null;
      const count = Math.min(120, ga.length);
      out.push({
        m,
        today,
        todayText:
          today === null
            ? "—"
            : isYield(id)
              ? `${today >= 0 ? "+" : "−"}${Math.abs(today).toFixed(1)} bp`
              : `${today >= 0 ? "+" : "−"}${Math.abs(today).toFixed(2)}%`,
        r20: pearson(tail(ga, 20), tail(mb, 20)),
        r50: pearson(tail(ga, 50), tail(mb, 50)),
        r100: pearson(tail(ga, 100), tail(mb, 100)),
        r20ago: pearson(tail(ga, 20, 10), tail(mb, 20, 10)),
        roll20: rolling(ga, mb, 20, count),
        roll50: rolling(ga, mb, 50, count),
        t: al.t.slice(-count),
      });
    }
    return out;
  }, [mk.data, gold.candles]);

  const missing = mk.data ? ORDER.filter((id) => !rows.some((r) => r.m.id === id)) : [];
  const gToday = g.changePct;
  const confirms = (r: Row) =>
    gToday === null || r.today === null || r.r50 === null || Math.abs(r.r50) < 0.3
      ? null
      : Math.sign(gToday) * Math.sign(r.today) * Math.sign(r.r50) > 0;
  const strongest = [...rows].sort((a, b) => Math.abs(b.r50 ?? 0) - Math.abs(a.r50 ?? 0))[0];
  const biggest = [...rows].sort(
    (a, b) => Math.abs((b.r20 ?? 0) - (b.r20ago ?? 0)) - Math.abs((a.r20 ?? 0) - (a.r20ago ?? 0)),
  )[0];
  const dxy = rows.find((r) => r.m.id === "DXY");
  const linked = rows.filter((r) => confirms(r) !== null);
  const sel = rows.find((r) => r.m.id === pick) ?? rows[0];

  const trendIn = (r: Row) => {
    if (r.r20 === null || r.r50 === null) return "—";
    const d = r.r20 - r.r50;
    if (Math.abs(d) < 0.15) return "Stable";
    return Math.abs(r.r20) > Math.abs(r.r50) ? `Strengthening (${r2(d)})` : `Weakening (${r2(d)})`;
  };

  const find = () =>
    setChanges(
      rows.map((r) => {
        const name = SHORT[r.m.id];
        if (r.r20 === null || r.r50 === null) return `${name}: not enough data.`;
        const d = r.r20 - r.r50;
        const two = r.r20ago === null ? 0 : r.r20 - r.r20ago;
        if (Math.abs(d) < 0.15 && Math.abs(two) < 0.15)
          return `${name}: steady at ${r2(r.r20)} (${corrLabel(r.r20).toLowerCase()}). Reliable as confirmation${Math.abs(r.r50) < 0.3 ? ", though the link is weak" : ""}.`;
        if (Math.sign(r.r20) !== Math.sign(r.r50) && Math.abs(r.r50) >= 0.3)
          return `${name}: the 20-day link (${r2(r.r20)}) has flipped against the 50-day (${r2(r.r50)}). Don't lean on it until they agree again.`;
        return `${name}: the 20-day link moved from ${r2(r.r20ago)} two weeks ago to ${r2(r.r20)} (50-day ${r2(r.r50)}). ${Math.abs(r.r20) > Math.abs(r.r50) ? "It is tightening, so it matters more right now." : "It is loosening, so give it less weight."}`;
      }),
    );

  const state = mk.error
    ? "disconnected"
    : !mk.data || !gold.loaded
      ? "connecting"
      : rows.length
        ? "live"
        : "unconfigured";
  return (
    <Page>
      <PageHeader
        title="Correlations"
        subtitle="XAUUSD against the dollar, yields, silver and stocks"
        chip={<StatusChip state={state} label={state === "live" ? "Daily closes" : undefined} />}
      />
      {!rows.length ? (
        <Panel>
          {mk.error ? (
            <ErrorNote>{mk.error}</ErrorNote>
          ) : state === "connecting" ? (
            <Loading label="Loading daily candles…" rows={5} />
          ) : (
            <Empty>No comparison market has daily candles from the data provider yet.</Empty>
          )}
        </Panel>
      ) : (
        <>
          <StatGrid>
            <Stat
              label="Strongest link · 50-day"
              value={SHORT[strongest.m.id]}
              sub={`${r2(strongest.r50)} · ${corrLabel(strongest.r50)}`}
            />
            <Stat
              label="Biggest change · 2 weeks"
              value={SHORT[biggest.m.id]}
              sub={`20-day ${r2(biggest.r20ago)} to ${r2(biggest.r20)}`}
            />
            <Stat
              label="Gold and dollar · 20-day"
              value={dxy ? r2(dxy.r20) : "—"}
              tone={dxy?.r20 != null ? (dxy.r20 < 0 ? "up" : "amber") : undefined}
              sub={
                !dxy
                  ? "No DXY feed"
                  : (dxy.r20 ?? 0) < -0.2
                    ? "The usual inverse link holds"
                    : "The usual inverse link is weak or broken"
              }
            />
            <Stat
              label="Confirming gold today"
              value={`${linked.filter((r) => confirms(r)).length} of ${linked.length}`}
              sub="Markets with a 50-day link of 0.3 or more that moved the way it predicts"
            />
          </StatGrid>

          <Panel title="Correlation coefficient of daily moves">
            <TableWrap>
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    {["Pair", "Last", "Today", "20-day", "50-day", "100-day", "Relationship", "Trend in link"].map(
                      (h, i) => (
                        <th key={h} className={cn(th, i > 0 && i < 6 && "text-right")}>
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody className="num">
                  {rows.map((r) => (
                    <tr key={r.m.id}>
                      <td className={cn(td, "font-sans whitespace-nowrap")}>XAUUSD vs {PAIR[r.m.id]}</td>
                      <td className={cn(td, "text-right")}>
                        {r.m.price != null
                          ? isYield(r.m.id)
                            ? `${formatNumber(r.m.price, 2)}%`
                            : formatNumber(r.m.price, 2)
                          : "—"}
                      </td>
                      <td className={cn(td, "text-right", r.today !== null && (r.today < 0 ? "text-down" : "text-up"))}>
                        {r.todayText}
                      </td>
                      {[r.r20, r.r50, r.r100].map((v, i) => (
                        <td
                          key={i}
                          className={cn(
                            td,
                            "text-right",
                            v !== null && Math.abs(v) >= 0.4 && (v > 0 ? "text-up" : "text-down"),
                          )}
                        >
                          {r2(v)}
                        </td>
                      ))}
                      <td className={cn(td, "font-sans whitespace-nowrap")}>{corrLabel(r.r50)}</td>
                      <td className={cn(td, "text-muted-foreground font-sans whitespace-nowrap")}>{trendIn(r)}</td>
                    </tr>
                  ))}
                  {missing.map((id) => (
                    <tr key={id}>
                      <td className={cn(td, "font-sans whitespace-nowrap")}>XAUUSD vs {PAIR[id]}</td>
                      <td className={cn(td, "text-muted-foreground font-sans")} colSpan={7}>
                        No free feed for this market from the data provider
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <Note>
              Pearson coefficient from −1 to +1 on daily moves (yields use the change in percentage points). Strong is
              0.7 or more, moderate 0.4 to 0.7.
            </Note>
          </Panel>

          <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4 @max-[1000px]:grid-cols-1">
            <Panel
              title="20-day and 50-day rolling correlation"
              right={
                <Seg
                  label="Market"
                  value={sel.m.id}
                  onChange={setPick}
                  options={rows.map((r) => ({ id: r.m.id, label: SHORT[r.m.id] }))}
                />
              }
            >
              <LineChart
                label={`Rolling correlation of gold with ${SHORT[sel.m.id]}`}
                height={240}
                zero
                times={sel.t}
                fmt={(v) => r2(v)}
                series={[
                  { label: "20-day", values: sel.roll20, color: "var(--color-primary)" },
                  { label: "50-day", values: sel.roll50, color: "var(--color-amber)" },
                ]}
                hlines={[
                  { value: 1, label: "+1", tone: "muted" },
                  { value: -1, label: "−1", tone: "muted" },
                ]}
              />
              <Legend
                items={[
                  { label: "20-day", color: "var(--color-primary)" },
                  { label: "50-day", color: "var(--color-amber)" },
                ]}
              />
              <Note>
                XAUUSD vs {SHORT[sel.m.id]}: 20-day {r2(sel.r20)}, 50-day {r2(sel.r50)}.{" "}
                {sel.r20 !== null &&
                  sel.r50 !== null &&
                  (Math.sign(sel.r20) === Math.sign(sel.r50)
                    ? "Both windows agree."
                    : "The windows disagree, so the link is shifting.")}
              </Note>
            </Panel>
            <Panel title="Today's moves">
              <table className="num w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className={th}>Market</th>
                    <th className={cn(th, "text-right")}>Today</th>
                    <th className={th}>For gold</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className={cn(td, "font-sans")}>XAUUSD</td>
                    <td className={cn(td, "text-right", (gToday ?? 0) < 0 ? "text-down" : "text-up")}>
                      {gToday === null ? "—" : `${gToday >= 0 ? "+" : "−"}${Math.abs(gToday).toFixed(2)}%`}
                    </td>
                    <td className={td} />
                  </tr>
                  {rows.map((r) => {
                    const c = confirms(r);
                    return (
                      <tr key={r.m.id}>
                        <td className={cn(td, "font-sans")}>{SHORT[r.m.id]}</td>
                        <td
                          className={cn(td, "text-right", r.today !== null && (r.today < 0 ? "text-down" : "text-up"))}
                        >
                          {r.todayText}
                        </td>
                        <td className={td}>
                          {c === null ? (
                            <Chip>Weak link</Chip>
                          ) : (
                            <Chip tone={c ? "up" : "down"}>{c ? "Confirms" : "Diverges"}</Chip>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <Note>Confirms means the market moved the way its 50-day link with gold predicts.</Note>
            </Panel>
          </div>

          <Panel
            title="Spot changing relationships"
            right={
              <button
                type="button"
                onClick={find}
                className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium"
              >
                Find changes
              </button>
            }
          >
            {changes ? (
              <ul className="m-0 grid gap-1.5 pl-4 text-[13px]">
                {changes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground m-0 text-[13px]">
                Compares each market&apos;s 20-day link with its 50-day link and with two weeks ago, then says what that
                means for using it as confirmation.
              </p>
            )}
          </Panel>
        </>
      )}
    </Page>
  );
}
