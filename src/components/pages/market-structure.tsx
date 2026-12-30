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
import { useHistory, useLive } from "@/hooks/use-history";
import { useDailyTrend, usePrevDay } from "@/hooks/use-prev-day";
import { formatNumber, signed } from "@/lib/format";
import { runStrategies, type Setup } from "@/lib/strategies";
import { atr } from "@/lib/strategies/indicators";
import { equalLevels, fvgs, orderBlocks, structure, sweeps, swings } from "@/lib/strategies/structure";
import { formatIstDay, formatIstTime } from "@/lib/time";
import type { Candle } from "@/lib/types";
import { cn } from "@/lib/utils";

const f2 = (v: number) => formatNumber(v, 2);
const when = (sec: number) => `${formatIstDay(sec * 1000)}, ${formatIstTime(sec * 1000)}`;
type Layer = "liq" | "fvg" | "ob" | "pd";

function analyse(c: Candle[]) {
  if (c.length < 40) return null;
  const a = atr(c, 14);
  const vol = a[a.length - 1] || c[c.length - 1].high - c[c.length - 1].low || 1;
  const sw = swings(c, 2);
  const st = structure(c, sw, 2);
  const gaps = fvgs(c, vol * 0.15);
  const raids = sweeps(c, sw, 2);
  const eq = equalLevels(c, sw, vol * 0.1);
  const obs = orderBlocks(c, st.events);
  // dealing range: the latest swing high and low
  const recentSw = sw.filter((s) => s.i >= c.length - 120);
  const hi = Math.max(...recentSw.filter((s) => s.kind === "high").map((s) => s.price), c[c.length - 1].high);
  const lo = Math.min(...recentSw.filter((s) => s.kind === "low").map((s) => s.price), c[c.length - 1].low);
  return { sw, st, gaps, raids, eq, obs, hi, lo, vol };
}

export function MarketStructure() {
  const [tf, setTf] = useState<"1h" | "4h">("1h");
  const h = useHistory("XAUUSD", tf);
  const prevDay = usePrevDay();
  const dailyTrend = useDailyTrend();
  const live = useLive("XAUUSD");
  const [layers, setLayers] = useState<Set<Layer>>(new Set(["liq", "fvg", "ob", "pd"]));
  const [found, setFound] = useState<{ at: number; setups: Setup[] } | null>(null);
  const c = h.candles;
  const r = useMemo(() => analyse(c), [c]);
  const price = live.price ?? c[c.length - 1]?.close ?? null;

  const chip = <StatusChip state={h.state} label={h.state === "live" ? h.source : undefined} />;
  if (!r || price === null)
    return (
      <Page>
        <PageHeader title="Liquidity and market structure" subtitle="XAUUSD · smart money concepts" chip={chip} />
        <Panel>{h.error ? <ErrorNote>{h.error}</ErrorNote> : <Loading label="Loading candles…" rows={5} />}</Panel>
      </Page>
    );

  const { st, gaps, raids, eq, obs, sw, hi, lo } = r;
  const lastEv = st.events[st.events.length - 1];
  const pos = hi > lo ? (price - lo) / (hi - lo) : 0.5;
  const eqm = (hi + lo) / 2;
  const highs = sw.filter(
    (s) => s.kind === "high" && s.price > price && !c.slice(s.i + 1).some((k) => k.high > s.price),
  );
  const lows = sw.filter((s) => s.kind === "low" && s.price < price && !c.slice(s.i + 1).some((k) => k.low < s.price));
  const bsl = highs.sort((x, y) => x.price - y.price)[0];
  const ssl = lows.sort((x, y) => y.price - x.price)[0];
  const lastSweep = raids[raids.length - 1];

  const events = [
    ...st.events.map((e) => ({
      time: e.time,
      label: `${e.kind} ${e.dir}`,
      level: e.level,
      read: e.kind === "BOS" ? `Trend continues ${e.dir}` : `Trend may be turning ${e.dir}`,
      tone: e.dir === "up" ? "up" : "down",
    })),
    ...raids.map((s) => ({
      time: s.time,
      label: s.dir === "down" ? "BSL sweep" : "SSL sweep",
      level: s.level,
      read: s.dir === "down" ? "Took highs, closed below" : "Took lows, closed above",
      tone: "amber",
    })),
  ]
    .sort((a, b) => b.time - a.time)
    .slice(0, 12);

  const pools = [
    ...eq.map((q) => ({
      name: q.kind === "high" ? "Equal highs" : "Equal lows",
      price: q.price,
      note: `${q.touches} ${q.kind}s within $${f2(r.vol * 0.1)}`,
    })),
    ...highs.slice(0, 4).map((s) => ({ name: "BSL", price: s.price, note: "Swing high above price" })),
    ...lows.slice(0, 4).map((s) => ({ name: "SSL", price: s.price, note: "Swing low below price" })),
  ].sort((a, b) => b.price - a.price);

  const gapRows = gaps.slice(-8).reverse();
  const obRows = obs.slice(-8).reverse();
  const toggle = (l: Layer) =>
    setLayers((s) => {
      const n = new Set(s);
      if (n.has(l)) n.delete(l);
      else n.add(l);
      return n;
    });

  return (
    <Page>
      <PageHeader title="Liquidity and market structure" subtitle="XAUUSD · smart money concepts" chip={chip} />
      <StatGrid>
        <Stat
          label={`Structure ${tf.toUpperCase()}`}
          value={st.trend === "up" ? "Bullish" : st.trend === "down" ? "Bearish" : "Ranging"}
          tone={st.trend === "up" ? "up" : st.trend === "down" ? "down" : "amber"}
          sub={lastEv ? `Last ${lastEv.kind} ${lastEv.dir} at ${f2(lastEv.level)}` : "No break yet"}
        />
        <Stat
          label="Premium or discount"
          value={pos > 0.5 ? "Premium" : "Discount"}
          tone={pos > 0.5 ? "down" : "up"}
          sub={`${Math.round(Math.min(1, Math.max(0, pos)) * 100)}% of range ${f2(lo)} to ${f2(hi)}. Equilibrium ${f2(eqm)}`}
        />
        <Stat
          label="Nearest liquidity"
          value={<span className="text-base">BSL {bsl ? f2(bsl.price) : "–"}</span>}
          sub={ssl ? `SSL ${f2(ssl.price)} · ${signed(ssl.price - price)} away` : "No swing low below price"}
        />
        <Stat
          label="Last sweep"
          value={lastSweep ? (lastSweep.dir === "down" ? "Buy-side" : "Sell-side") : "None"}
          tone={lastSweep ? "amber" : undefined}
          sub={
            lastSweep
              ? `Took ${f2(lastSweep.level)} · ${when(lastSweep.time)} IST`
              : "No stop raid in the recent candles"
          }
        />
      </StatGrid>

      <Panel
        title="Structure map"
        right={
          <>
            <Seg
              label="Timeframe"
              value={tf}
              onChange={setTf}
              options={[
                { id: "1h", label: "1H" },
                { id: "4h", label: "4H" },
              ]}
            />
            {(
              [
                ["liq", "Liquidity"],
                ["fvg", "FVG"],
                ["ob", "Order blocks"],
                ["pd", "Premium and discount"],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                aria-pressed={layers.has(k)}
                onClick={() => toggle(k)}
                className={cn(
                  "min-h-8 rounded-lg border px-3 text-xs pointer-coarse:min-h-10",
                  layers.has(k) ? "border-primary/50 bg-primary/10 text-foreground" : "text-muted-foreground",
                )}
              >
                {l}
              </button>
            ))}
          </>
        }
      >
        <StructureMap
          c={c.slice(-120)}
          offset={Math.max(0, c.length - 120)}
          r={r}
          price={price}
          layers={layers}
          bsl={highs}
          ssl={lows}
        />
        <div className="text-muted-foreground mt-6 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <span>
            <i className="bg-up mr-1 inline-block size-2 rounded-full" />
            BOS and CHoCH up
          </span>
          <span>
            <i className="bg-down mr-1 inline-block size-2 rounded-full" />
            BOS and CHoCH down
          </span>
          <span>
            <i className="text-amber mr-1 not-italic">✕</i>Sweep
          </span>
          <span>
            <i className="bg-primary/30 mr-1 inline-block size-2" />
            Fair value gap
          </span>
          <span>
            <i className="bg-amber/30 mr-1 inline-block size-2" />
            Order block
          </span>
        </div>
      </Panel>

      <div className="grid grid-cols-2 gap-6 @max-[1000px]:grid-cols-1">
        <Panel title="Structure breaks and sweeps">
          {events.length ? (
            <TableWrap>
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className={th}>Time IST</th>
                    <th className={th}>Event</th>
                    <th className={cn(th, "text-right")}>Level</th>
                    <th className={th}>Read</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((e, i) => (
                    <tr key={i}>
                      <td className={cn(td, "whitespace-nowrap")}>{when(e.time)}</td>
                      <td className={td}>
                        <Chip tone={e.tone as "up" | "down" | "amber"}>{e.label}</Chip>
                      </td>
                      <td className={cn(td, "num text-right")}>{f2(e.level)}</td>
                      <td className={cn(td, "text-muted-foreground")}>{e.read}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ) : (
            <Empty>No breaks or sweeps yet.</Empty>
          )}
        </Panel>
        <Panel title="Liquidity pools">
          {pools.length ? (
            <TableWrap>
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className={th}>Pool</th>
                    <th className={cn(th, "text-right")}>Price</th>
                    <th className={cn(th, "text-right")}>From price</th>
                    <th className={th}>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {pools.map((p, i) => (
                    <tr key={i}>
                      <td className={td}>{p.name}</td>
                      <td className={cn(td, "num text-right")}>{f2(p.price)}</td>
                      <td className={cn(td, "num text-right", p.price > price ? "text-up" : "text-down")}>
                        {signed(p.price - price)}
                      </td>
                      <td className={cn(td, "text-muted-foreground")}>{p.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ) : (
            <Empty>No untaken swing highs or lows near price.</Empty>
          )}
        </Panel>
        <Panel title="Fair value gaps">
          {gapRows.length ? (
            <TableWrap>
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className={th}>Formed IST</th>
                    <th className={th}>Side</th>
                    <th className={cn(th, "text-right")}>Zone</th>
                    <th className={th}>State</th>
                  </tr>
                </thead>
                <tbody>
                  {gapRows.map((g) => (
                    <tr key={g.time}>
                      <td className={cn(td, "whitespace-nowrap")}>{when(g.time)}</td>
                      <td className={cn(td, g.dir === "up" ? "text-up" : "text-down")}>
                        {g.dir === "up" ? "Bullish" : "Bearish"}
                      </td>
                      <td className={cn(td, "num text-right whitespace-nowrap")}>
                        {f2(g.bottom)} – {f2(g.top)}
                      </td>
                      <td className={td}>
                        <Chip tone={g.state === "open" ? "blue" : g.state === "inverted" ? "down" : "muted"}>
                          {g.state === "open"
                            ? "Open"
                            : g.state === "tapped"
                              ? "Tapped"
                              : g.state === "filled"
                                ? "Filled"
                                : "Inverted"}
                        </Chip>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ) : (
            <Empty>No gaps larger than 0.15 ATR.</Empty>
          )}
        </Panel>
        <Panel title="Order blocks">
          {obRows.length ? (
            <TableWrap>
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className={th}>Formed IST</th>
                    <th className={th}>Side</th>
                    <th className={cn(th, "text-right")}>Zone</th>
                    <th className={th}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {obRows.map((o) => (
                    <tr key={o.time}>
                      <td className={cn(td, "whitespace-nowrap")}>{when(o.time)}</td>
                      <td className={cn(td, o.dir === "up" ? "text-up" : "text-down")}>
                        {o.dir === "up" ? "Bullish" : "Bearish"}
                      </td>
                      <td className={cn(td, "num text-right whitespace-nowrap")}>
                        {f2(o.bottom)} – {f2(o.top)}
                      </td>
                      <td className={td}>
                        <Chip tone={o.mitigated ? "muted" : "blue"}>{o.mitigated ? "Tested" : "Fresh"}</Chip>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ) : (
            <Empty>No order blocks still standing.</Empty>
          )}
          <Note>Blocks that price has closed through are dropped.</Note>
        </Panel>
      </div>

      <Panel
        title="Find institutional-style setups"
        right={
          <button
            type="button"
            onClick={() =>
              setFound({
                at: Date.now(),
                setups: runStrategies({ candles: c, tf: "1h", decimals: 2, prevDay, dailyTrend }).setups.filter(
                  (s) => s.family === "ICT" || s.family === "SMC" || s.family === "CRT",
                ),
              })
            }
            className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium"
          >
            Find setups
          </button>
        }
      >
        {found ? (
          found.setups.length ? (
            <ul className="m-0 grid list-none gap-2.5 p-0">
              {found.setups.map((s) => (
                <li key={s.id} className="rounded-lg border p-3 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <b className="font-medium">{s.strategy}</b>
                    <Chip tone={s.direction === "long" ? "up" : "down"}>
                      {s.direction === "long" ? "Long" : "Short"}
                    </Chip>
                    <Chip tone={s.status === "active" ? "blue" : "muted"}>
                      {s.status === "active" ? "Active" : "Watch"}
                    </Chip>
                    <span className="text-muted-foreground text-xs">{when(s.time)} IST</span>
                  </div>
                  <p className="m-0 mt-1">{s.reason}</p>
                  <div className="num text-muted-foreground mt-1 flex flex-wrap gap-x-3 text-xs">
                    {s.entry !== null && <span>Entry {f2(s.entry)}</span>}
                    {s.stop !== null && <span>Stop {f2(s.stop)}</span>}
                    {s.target !== null && <span>Target {f2(s.target)}</span>}
                    {s.rr !== null && <span>1 : {s.rr.toFixed(1)}</span>}
                    {s.confirmations.length > 0 && <span>{s.confirmations.join(" · ")}</span>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No ICT, SMC or CRT setup on the {tf.toUpperCase()} candles right now.</Empty>
          )
        ) : (
          <p className="text-muted-foreground m-0 text-[13px]">
            Checks the map for a sweep, a change of character, price in discount or premium, and a fresh gap or order
            block to enter from.
          </p>
        )}
        <Note>{found ? `Checked at ${formatIstTime(found.at)} IST. ` : ""}Ideas for study, not advice.</Note>
      </Panel>
    </Page>
  );
}

function StructureMap({
  c,
  offset,
  r,
  price,
  layers,
  bsl,
  ssl,
}: {
  c: Candle[];
  offset: number;
  r: NonNullable<ReturnType<typeof analyse>>;
  price: number;
  layers: Set<Layer>;
  bsl: { price: number; i: number }[];
  ssl: { price: number; i: number }[];
}) {
  const n = c.length;
  const hi = Math.max(...c.map((k) => k.high), price);
  const lo = Math.min(...c.map((k) => k.low), price);
  const pad = (hi - lo) * 0.05 || 1;
  const top = hi + pad;
  const bot = lo - pad;
  const y = (p: number) => ((top - p) / (top - bot)) * 100;
  const w = 100 / n;
  const x = (i: number) => (i - offset) * w + w / 2;
  const vis = (i: number) => i >= offset;
  const eqm = (r.hi + r.lo) / 2;
  const days: { i: number; label: string }[] = [];
  let lastDay = "";
  c.forEach((k, i) => {
    const d = formatIstDay(k.time * 1000);
    if (d !== lastDay) {
      if (lastDay) days.push({ i, label: d.replace(/^\w+ /, "") });
      lastDay = d;
    }
  });
  const step = Math.ceil(days.length / 6);
  const dayTicks = days.filter((_, k) => k % step === 0);
  const ticks = [0.1, 0.3, 0.5, 0.7, 0.9].map((k) => bot + (top - bot) * k);

  return (
    <div className="relative h-[440px] @max-[640px]:h-[340px]">
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        role="img"
        aria-label="Candles with structure breaks, sweeps, gaps and order blocks"
      >
        {layers.has("pd") && r.hi > r.lo && (
          <>
            <rect
              x="0"
              width="100"
              y={y(r.hi)}
              height={Math.max(0, y(eqm) - y(r.hi))}
              fill="var(--color-down)"
              fillOpacity="0.05"
            />
            <rect
              x="0"
              width="100"
              y={y(eqm)}
              height={Math.max(0, y(r.lo) - y(eqm))}
              fill="var(--color-up)"
              fillOpacity="0.05"
            />
            <line
              x1="0"
              x2="100"
              y1={y(eqm)}
              y2={y(eqm)}
              stroke="var(--color-muted-foreground)"
              strokeOpacity="0.5"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
        {layers.has("fvg") &&
          r.gaps
            .filter((g) => vis(g.i) && g.state !== "filled" && g.state !== "inverted")
            .map((g) => (
              <rect
                key={g.time}
                x={x(g.i) - w / 2}
                width={100 - (x(g.i) - w / 2)}
                y={y(g.top)}
                height={Math.max(0.3, y(g.bottom) - y(g.top))}
                fill="var(--color-primary)"
                fillOpacity="0.18"
              />
            ))}
        {layers.has("ob") &&
          r.obs
            .filter((o) => vis(o.i))
            .map((o) => (
              <rect
                key={o.time}
                x={x(o.i) - w / 2}
                width={100 - (x(o.i) - w / 2)}
                y={y(o.top)}
                height={Math.max(0.3, y(o.bottom) - y(o.top))}
                fill="var(--color-amber)"
                fillOpacity="0.16"
              />
            ))}
        {layers.has("liq") &&
          [...bsl.slice(0, 4), ...ssl.slice(0, 4)]
            .filter((s) => vis(s.i))
            .map((s) => (
              <line
                key={`${s.i}-${s.price}`}
                x1={x(s.i)}
                x2="100"
                y1={y(s.price)}
                y2={y(s.price)}
                stroke={s.price > price ? "var(--color-up)" : "var(--color-down)"}
                strokeOpacity="0.6"
                strokeDasharray="1 2"
                vectorEffect="non-scaling-stroke"
              />
            ))}
        {c.map((k, i) => {
          const col = k.close >= k.open ? "var(--color-up)" : "var(--color-down)";
          return (
            <g key={k.time}>
              <line
                x1={i * w + w / 2}
                x2={i * w + w / 2}
                y1={y(k.high)}
                y2={y(k.low)}
                stroke={col}
                vectorEffect="non-scaling-stroke"
              />
              <rect
                x={i * w + w * 0.2}
                width={w * 0.6}
                y={y(Math.max(k.open, k.close))}
                height={Math.max(0.25, Math.abs(y(k.open) - y(k.close)))}
                fill={col}
              />
            </g>
          );
        })}
        {r.st.events
          .filter((e) => vis(e.swingIndex) || vis(e.i))
          .map((e) => (
            <line
              key={`${e.i}-${e.dir}`}
              x1={x(Math.max(e.swingIndex, offset))}
              x2={x(e.i)}
              y1={y(e.level)}
              y2={y(e.level)}
              stroke={e.dir === "up" ? "var(--color-up)" : "var(--color-down)"}
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        <line
          x1="0"
          x2="100"
          y1={y(price)}
          y2={y(price)}
          stroke="var(--color-primary)"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {r.st.events
        .filter((e) => vis(e.i))
        .map((e) => (
          <span
            key={`l${e.i}-${e.dir}`}
            className={cn(
              "absolute -translate-x-1/2 text-[9px] font-semibold",
              e.dir === "up" ? "text-up -translate-y-full" : "text-down",
            )}
            style={{ left: `${x(e.i)}%`, top: `${y(e.level)}%` }}
          >
            {e.kind}
          </span>
        ))}
      {layers.has("liq") &&
        r.raids
          .filter((s) => vis(s.i))
          .map((s) => (
            <span
              key={`s${s.i}`}
              className="text-amber absolute -translate-x-1/2 -translate-y-1/2 text-[11px]"
              style={{ left: `${x(s.i)}%`, top: `${y(s.extreme)}%` }}
            >
              ✕
            </span>
          ))}
      {layers.has("pd") && r.hi > r.lo && (
        <>
          <span className="text-down/80 absolute right-1 text-[11px]" style={{ top: `${y(r.hi) + 0.5}%` }}>
            Premium
          </span>
          <span
            className="text-up/80 absolute right-1 -translate-y-full text-[11px]"
            style={{ top: `${y(r.lo) - 0.5}%` }}
          >
            Discount
          </span>
        </>
      )}
      {ticks.map((t) => (
        <span
          key={t}
          className="num text-muted-foreground absolute left-1 -translate-y-1/2 text-[11px]"
          style={{ top: `${y(t)}%` }}
        >
          {f2(t)}
        </span>
      ))}
      <span
        className="num bg-primary text-primary-foreground absolute right-0 -translate-y-1/2 rounded px-1 text-[11px]"
        style={{ top: `${y(price)}%` }}
      >
        {f2(price)}
      </span>
      <div className="text-muted-foreground absolute right-0 -bottom-5 left-0 h-4 text-[11px]">
        {dayTicks.map((d) => (
          <span key={d.i} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${d.i * w}%` }}>
            {d.label}
          </span>
        ))}
      </div>
    </div>
  );
}
