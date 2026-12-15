"use client";

import { useMemo, useState } from "react";
import { z } from "zod";
import {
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
import { useHistory, useMarkets } from "@/hooks/use-history";
import { localStore } from "@/hooks/use-local";
import { alignDaily, corrLabel, lastFinite, pctChanges, pearson, srLevels } from "@/lib/analysis";
import { formatNumber, signed } from "@/lib/format";
import { ema, rsi } from "@/lib/strategies/indicators";
import type { Candle } from "@/lib/types";
import { cn } from "@/lib/utils";

const prefs = localStore("isobar.dxy.v1", z.object({ alertPct: z.number() }), { alertPct: 0.3 });
const f2 = (v: number) => formatNumber(v, 2);
const pct = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}%`;
const chg = (c: Candle[], n: number) =>
  c.length > n ? ((c[c.length - 1].close - c[c.length - 1 - n].close) / c[c.length - 1 - n].close) * 100 : null;
const WINDOWS = { "5d": 5, "1m": 22, "3m": 66 } as const;

export function UsdDxy() {
  const mk = useMarkets();
  const gold = useHistory("XAUUSD", "1d", false);
  const [tf, setTf] = useState<"1h" | "1d">("1h");
  const [win, setWin] = useState<keyof typeof WINDOWS>("1m");
  const [p, setP] = prefs.use();
  const dxy = mk.data?.markets.find((m) => m.id === "DXY");

  const calc = useMemo(() => {
    if (!dxy || dxy.daily.length < 30) return null;
    const d = dxy.daily;
    const cl = d.map((k) => k.close);
    const e20 = lastFinite(ema(cl, 20));
    const e50 = lastFinite(ema(cl, 50));
    const e200 = lastFinite(ema(cl, Math.min(200, cl.length - 1)));
    const rD = lastFinite(rsi(cl, 14));
    const rH =
      dxy.hourly.length > 20
        ? lastFinite(
            rsi(
              dxy.hourly.map((k) => k.close),
              14,
            ),
          )
        : NaN;
    const c10 = chg(d, 10);
    const c20 = chg(d, 20);
    const price = dxy.price ?? cl[cl.length - 1];
    const sr = srLevels(dxy.hourly.slice(-240), price, 3);
    const trend =
      c10 === null
        ? "—"
        : price > e20 && e20 > e50 && c10 > 0.4
          ? "Rising"
          : price < e20 && e20 < e50 && c10 < -0.4
            ? "Falling"
            : "Sideways";
    return { e20, e50, e200, rD, rH, c10, c20, sr, trend, price };
  }, [dxy]);

  const chart = useMemo(() => {
    if (!dxy) return null;
    const c = tf === "1h" ? dxy.hourly.slice(-160) : dxy.daily.slice(-160);
    const src = tf === "1h" ? dxy.hourly : dxy.daily;
    const all = src.map((k) => k.close);
    const cut = src.length - c.length;
    const e20 = ema(all, 20).slice(cut);
    const e50 = ema(all, 50).slice(cut);
    return {
      t: c.map((k) => k.time),
      close: c.map((k) => k.close),
      e20: e20.map((v) => (Number.isFinite(v) ? v : null)),
      e50: e50.map((v) => (Number.isFinite(v) ? v : null)),
    };
  }, [dxy, tf]);

  const vs = useMemo(() => {
    if (!dxy || gold.candles.length < 10) return null;
    const al = alignDaily(gold.candles, dxy.daily);
    const n = Math.min(WINDOWS[win], al.t.length - 1);
    if (n < 3) return null;
    const t = al.t.slice(-n - 1);
    const a = al.a.slice(-n - 1);
    const b = al.b.slice(-n - 1);
    const r = pearson(pctChanges(a), pctChanges(b));
    return { t, g: a.map((v) => ((v - a[0]) / a[0]) * 100), d: b.map((v) => ((v - b[0]) / b[0]) * 100), r };
  }, [dxy, gold.candles, win]);

  const state = mk.error ? "disconnected" : !mk.data ? "connecting" : dxy?.price != null ? "live" : "unconfigured";
  const header = (
    <PageHeader
      title="USD strength and DXY"
      subtitle="US dollar index · context for gold"
      chip={
        <StatusChip
          state={state}
          label={
            state === "live" ? (dxy?.symbol ?? undefined) : state === "unconfigured" ? "No free DXY feed" : undefined
          }
        />
      }
    />
  );
  if (!dxy || !calc)
    return (
      <Page>
        {header}
        <Panel>
          {mk.error ? (
            <ErrorNote>{mk.error}</ErrorNote>
          ) : !mk.data ? (
            <Loading label="Loading the dollar index…" rows={5} />
          ) : (
            <Empty>
              {dxy?.error ??
                "The data provider does not list the US dollar index (DXY), so this page has nothing to show. Gold, silver and the other pages still work."}
            </Empty>
          )}
        </Panel>
      </Page>
    );

  const day = dxy.reference ? ((calc.price - dxy.reference) / dxy.reference) * 100 : null;
  const read = day === null ? "Neutral" : day <= -0.15 ? "Supportive" : day >= 0.15 ? "Headwind" : "Neutral";
  const res1 = calc.sr.filter((l) => l.kind === "resistance").at(-1);
  const sup1 = calc.sr.find((l) => l.kind === "support");
  const near = Math.abs(calc.price) * 0.0012;
  const alerts = [
    day !== null &&
      Math.abs(day) >= p.alertPct && {
        t: day < 0 ? "Dollar weakness" : "Dollar strength",
        m: `DXY is ${day < 0 ? "down" : "up"} ${Math.abs(day).toFixed(2)}% today, past your ${p.alertPct}% alert. ${day < 0 ? "A softer dollar usually supports gold." : "A firmer dollar usually weighs on gold."}`,
        tone: day < 0 ? "up" : "down",
      },
    res1 &&
      res1.price - calc.price <= near && {
        t: "Near resistance",
        m: `DXY is ${f2(res1.price - calc.price)} below resistance at ${f2(res1.price)}.`,
        tone: "amber",
      },
    sup1 &&
      calc.price - sup1.price <= near && {
        t: "Near support",
        m: `DXY is ${f2(calc.price - sup1.price)} above support at ${f2(sup1.price)}.`,
        tone: "amber",
      },
  ].filter(Boolean) as { t: string; m: string; tone: "up" | "down" | "amber" }[];

  return (
    <Page>
      {header}
      <StatGrid>
        <Stat
          label="DXY"
          value={f2(calc.price)}
          tone={day === null ? undefined : day < 0 ? "down" : "up"}
          sub={
            day !== null && dxy.reference
              ? `${signed(calc.price - dxy.reference)} (${pct(day)}) today`
              : "No change figure yet"
          }
        />
        <Stat label="Trend" value={calc.trend} sub={calc.c10 !== null ? `10-day change ${pct(calc.c10)}` : undefined} />
        <Stat
          label="RSI 14 daily"
          value={Number.isFinite(calc.rD) ? Math.round(calc.rD) : "—"}
          sub={calc.rD > 60 ? "Strong" : calc.rD < 40 ? "Weak" : calc.rD >= 50 ? "Leaning strong" : "Leaning weak"}
        />
        <Stat
          label="Read for gold"
          value={read}
          tone={read === "Supportive" ? "up" : read === "Headwind" ? "down" : undefined}
          sub={
            read === "Supportive"
              ? "A softer dollar helps gold"
              : read === "Headwind"
                ? "A firmer dollar weighs on gold"
                : "The dollar gives no clear push"
          }
        />
      </StatGrid>

      <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-4 @max-[1000px]:grid-cols-1">
        <Panel
          title="DXY chart"
          right={
            <Seg
              label="Timeframe"
              value={tf}
              onChange={setTf}
              options={[
                { id: "1h", label: "1H" },
                { id: "1d", label: "1D" },
              ]}
            />
          }
        >
          {chart && (
            <LineChart
              label="US dollar index with EMA 20 and 50"
              times={chart.t}
              fmt={f2}
              series={[
                { label: "DXY", values: chart.close, color: "var(--color-foreground)" },
                { label: "EMA 20", values: chart.e20, color: "var(--color-primary)", width: 1.2 },
                { label: "EMA 50", values: chart.e50, color: "var(--color-amber)", width: 1.2 },
              ]}
              hlines={calc.sr.map((l) => ({
                value: l.price,
                label: l.kind === "resistance" ? "RES" : "SUP",
                tone: l.kind === "resistance" ? "up" : "down",
              }))}
              last={{ value: calc.price, label: f2(calc.price) }}
            />
          )}
          <Legend
            items={[
              { label: "DXY", color: "var(--color-foreground)" },
              { label: "EMA 20", color: "var(--color-primary)" },
              { label: "EMA 50", color: "var(--color-amber)" },
            ]}
          />
        </Panel>
        <div className="grid content-start gap-4 @min-[640px]:@max-[1000px]:grid-cols-2">
          <Panel title="EMA 20 / 50 / 200">
            <table className="num w-full border-collapse text-[13px]">
              <thead>
                <tr>
                  <th className={th}>EMA</th>
                  <th className={cn(th, "text-right")}>Daily</th>
                  <th className={cn(th, "text-right")}>DXY is</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ["EMA 20", calc.e20],
                    ["EMA 50", calc.e50],
                    ["EMA 200", calc.e200],
                  ] as const
                ).map(([k, v]) => (
                  <tr key={k}>
                    <td className={cn(td, "font-sans")}>{k}</td>
                    <td className={cn(td, "text-right")}>{Number.isFinite(v) ? f2(v) : "—"}</td>
                    <td className={cn(td, "text-right", calc.price > v ? "text-up" : "text-down")}>
                      {Number.isFinite(v)
                        ? `${calc.price > v ? "Above" : "Below"} ${pct(((calc.price - v) / v) * 100)}`
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {dxy.daily.length < 200 && <Note>EMA 200 uses the {dxy.daily.length} daily bars available.</Note>}
          </Panel>
          <Panel title="RSI and momentum">
            <dl className="num m-0 grid grid-cols-2 gap-3 text-xs">
              {(
                [
                  ["RSI daily", Number.isFinite(calc.rD) ? calc.rD.toFixed(1) : "—"],
                  ["RSI hourly", Number.isFinite(calc.rH) ? calc.rH.toFixed(1) : "—"],
                  ["10-day change", calc.c10 !== null ? pct(calc.c10) : "—"],
                  ["20-day change", calc.c20 !== null ? pct(calc.c20) : "—"],
                ] as const
              ).map(([k, v]) => (
                <div key={k}>
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="m-0 mt-0.5 text-base">{v}</dd>
                </div>
              ))}
            </dl>
            <Note>
              {calc.c10 === null
                ? ""
                : `Momentum is ${Math.abs(calc.c10) < 0.5 ? "mildly " : ""}${calc.c10 < 0 ? "falling" : "rising"} over 10 days.`}
            </Note>
          </Panel>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4 @max-[1100px]:grid-cols-2 @max-[720px]:grid-cols-1">
        <Panel title="Support and resistance">
          {calc.sr.length ? (
            <TableWrap>
              <table className="num w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className={th}>Level</th>
                    <th className={cn(th, "text-right")}>DXY</th>
                    <th className={cn(th, "text-right")}>Away</th>
                  </tr>
                </thead>
                <tbody>
                  {calc.sr.map((l, i) => {
                    const idx =
                      l.kind === "resistance"
                        ? calc.sr.filter((x) => x.kind === "resistance").length - i
                        : i - calc.sr.filter((x) => x.kind === "resistance").length + 1;
                    return (
                      <tr
                        key={l.price}
                        className={cn(
                          i > 0 &&
                            l.kind === "support" &&
                            calc.sr[i - 1].kind === "resistance" &&
                            "border-t-primary border-t-2",
                        )}
                      >
                        <td className={cn(td, "font-sans")}>
                          {l.kind === "resistance" ? "Resistance" : "Support"} {idx}
                        </td>
                        <td className={cn(td, "text-right")}>{f2(l.price)}</td>
                        <td className={cn(td, "text-right", l.kind === "resistance" ? "text-up" : "text-down")}>
                          {signed(l.price - calc.price)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          ) : (
            <Empty>Not enough hourly swings yet.</Empty>
          )}
          <Note>From swing points on the last 10 days of hourly candles.</Note>
        </Panel>
        <Panel title="Dollar alerts">
          {alerts.length ? (
            <ul className="m-0 grid list-none gap-2.5 p-0">
              {alerts.map((a) => (
                <li key={a.t} className="rounded-lg border p-3 text-[13px]">
                  <b
                    className={cn(
                      "font-medium",
                      a.tone === "up" ? "text-up" : a.tone === "down" ? "text-down" : "text-amber",
                    )}
                  >
                    {a.t}
                  </b>
                  <p className="text-muted-foreground m-0 mt-0.5 text-xs">{a.m}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground m-0 text-[13px]">
              Nothing to flag: the dollar is inside your alert and away from its levels.
            </p>
          )}
          <div className="mt-3 grid gap-1.5 text-xs">
            <span className="text-muted-foreground">Alert when DXY moves more than</span>
            <Seg
              label="DXY move alert"
              value={String(p.alertPct)}
              onChange={(v) => setP({ alertPct: Number(v) })}
              options={[
                { id: "0.2", label: "0.2%" },
                { id: "0.3", label: "0.3%" },
                { id: "0.5", label: "0.5%" },
              ]}
            />
          </div>
        </Panel>
        <Panel
          title="DXY vs XAUUSD"
          className="@max-[1100px]:col-span-full"
          right={
            <Seg
              label="Window"
              value={win}
              onChange={setWin}
              options={[
                { id: "5d", label: "5 days" },
                { id: "1m", label: "1 month" },
                { id: "3m", label: "3 months" },
              ]}
            />
          }
        >
          {vs ? (
            <>
              <LineChart
                label="Gold and dollar index percent change"
                height={220}
                zero
                times={vs.t}
                fmt={pct}
                series={[
                  { label: "XAUUSD % change", values: vs.g, color: "var(--color-amber)" },
                  { label: "DXY % change", values: vs.d, color: "var(--color-primary)" },
                ]}
              />
              <Legend
                items={[
                  { label: "XAUUSD % change", color: "var(--color-amber)" },
                  { label: "DXY % change", color: "var(--color-primary)" },
                ]}
              />
              <Note>
                Over this window gold moved {pct(vs.g[vs.g.length - 1])} and DXY {pct(vs.d[vs.d.length - 1])}.
                Correlation of their daily moves: {vs.r === null ? "—" : vs.r.toFixed(2)},{" "}
                {corrLabel(vs.r).toLowerCase()}.
              </Note>
            </>
          ) : (
            <Empty>Waiting for gold&apos;s daily candles.</Empty>
          )}
        </Panel>
      </div>
    </Page>
  );
}
