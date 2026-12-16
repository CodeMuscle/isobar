"use client";

import { useMemo, useState } from "react";
import { z } from "zod";
import {
  Chip,
  Empty,
  ErrorNote,
  Field,
  inputCls,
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
import { localStore } from "@/hooks/use-local";
import { useNow } from "@/hooks/use-now";
import { lastFinite, pivots, rangeIn, srLevels, weeks, windowsOf, type SessionId } from "@/lib/analysis";
import { formatNumber, signed } from "@/lib/format";
import { atr } from "@/lib/strategies/indicators";
import { formatIstDay, formatIstTime } from "@/lib/time";
import type { Candle } from "@/lib/types";
import { cn } from "@/lib/utils";

interface Level {
  name: string;
  short: string;
  price: number;
  type: "1H S/R" | "Pivot" | "Session" | "Day" | "Week" | "Open";
}

const marksSchema = z.object({
  side: z.enum(["long", "short"]),
  entry: z.number(),
  stop: z.number(),
  exit1: z.number(),
  exit2: z.number().nullable(),
  savedAt: z.number(),
});
type Marks = z.infer<typeof marksSchema>;
const marksStore = localStore("isobar.key-levels.v1", marksSchema.nullable(), null);

const f2 = (v: number) => formatNumber(v, 2);

/** Daily, weekly, pivot, session and swing levels for XAUUSD, sorted by price. */
function useLevels(h1: Candle[], d1: Candle[], price: number | null, now: number) {
  return useMemo(() => {
    if (!h1.length || d1.length < 3 || price === null || !now) return null;
    const today = d1[d1.length - 1];
    const prev = d1[d1.length - 2];
    const wk = weeks(d1);
    const thisWeek = wk[wk.length - 1];
    const lastWeek = wk.length > 1 ? wk[wk.length - 2] : null;
    const dAtr = lastFinite(atr(d1, 14)) || null;
    const piv = pivots(prev.high, prev.low, prev.close);

    const sessions = (["asian", "london", "newyork"] as SessionId[]).map((id) => {
      const wins = windowsOf(id, now - 3 * 864e5, now + 1).sort((a, b) => b.start - a.start);
      const w = wins.find((x) => x.start <= now);
      const r = w ? rangeIn(h1, { start: w.start, end: Math.min(w.end, now + 1) }) : null;
      return { id, w, r, open: w ? now < w.end : false };
    });

    const lv: Level[] = [];
    for (const s of srLevels(h1.slice(-300), price, 3)) {
      const nth = s.kind === "resistance" ? "Resistance" : "Support";
      lv.push({
        name: `${nth} · ${s.touches} touch${s.touches === 1 ? "" : "es"}`,
        short: s.kind === "resistance" ? "RES" : "SUP",
        price: s.price,
        type: "1H S/R",
      });
    }
    (["R3", "R2", "R1", "P", "S1", "S2", "S3"] as const).forEach((k) =>
      lv.push({
        name: k === "P" ? "Pivot point (P)" : `Pivot ${k}`,
        short: k === "P" ? "PIVOT" : k,
        price: piv[k],
        type: "Pivot",
      }),
    );
    const SHORT: Record<string, string> = { asian: "ASIA", london: "LDN", newyork: "NY" };
    const NAME: Record<string, string> = { asian: "Asian", london: "London", newyork: "New York" };
    for (const s of sessions)
      if (s.r) {
        lv.push({ name: `${NAME[s.id]} session high`, short: `${SHORT[s.id]} H`, price: s.r.high, type: "Session" });
        lv.push({ name: `${NAME[s.id]} session low`, short: `${SHORT[s.id]} L`, price: s.r.low, type: "Session" });
      }
    lv.push({ name: "Previous day high (PDH)", short: "PDH", price: prev.high, type: "Day" });
    lv.push({ name: "Previous day low (PDL)", short: "PDL", price: prev.low, type: "Day" });
    if (lastWeek) {
      lv.push({ name: "Previous week high (PWH)", short: "PWH", price: lastWeek.high, type: "Week" });
      lv.push({ name: "Previous week low (PWL)", short: "PWL", price: lastWeek.low, type: "Week" });
    }
    lv.push({ name: "Daily open", short: "D OPEN", price: today.open, type: "Open" });
    lv.push({ name: "Weekly open", short: "W OPEN", price: thisWeek.open, type: "Open" });
    lv.sort((a, b) => b.price - a.price);
    return { lv, today, prev, thisWeek, lastWeek, dAtr, piv, sessions };
  }, [h1, d1, price, now]);
}

function suggest(lv: Level[], price: number, side: "long" | "short", a: number): Omit<Marks, "savedAt"> | null {
  const gap = a * 0.05;
  const uniq: Level[] = [];
  for (const l of [...lv].sort((x, y) => x.price - y.price))
    if (!uniq.length || l.price - uniq[uniq.length - 1].price > gap) uniq.push(l);
  const below = uniq.filter((l) => l.price < price).reverse();
  const above = uniq.filter((l) => l.price > price);
  const [pull, beyond] = side === "long" ? [below, above] : [above, below];
  if (pull.length < 2 || beyond.length < 1) return null;
  const entry = pull[0].price;
  const stop = side === "long" ? pull[1].price - a * 0.1 : pull[1].price + a * 0.1;
  const risk = Math.abs(entry - stop);
  // Targets: the first levels the other way that pay at least 1R and 2R.
  const t1 = beyond.find((l) => Math.abs(l.price - entry) >= risk);
  if (!t1) return null;
  const t2 = beyond.find((l) => Math.abs(l.price - entry) >= Math.max(2 * risk, Math.abs(t1.price - entry) + gap));
  return { side, entry, stop, exit1: t1.price, exit2: t2?.price ?? null };
}

export function KeyLevels() {
  const now = useNow();
  const live = useLive("XAUUSD");
  const h1 = useHistory("XAUUSD", "1h");
  const d1 = useHistory("XAUUSD", "1d");
  const price = live.price ?? h1.candles[h1.candles.length - 1]?.close ?? null;
  const minute = Math.floor(now / 60_000);
  const data = useLevels(h1.candles, d1.candles, price === null ? null : Math.round(price * 4) / 4, minute * 60_000);
  const [marks, setMarks] = marksStore.use();
  const [side, setSide] = useState<"long" | "short">(marks?.side ?? "long");
  const [draft, setDraft] = useState<Record<"entry" | "stop" | "exit1" | "exit2", string> | null>(null);

  const state = d1.loaded && h1.loaded ? live.state : h1.state;
  if (!data || price === null)
    return (
      <Page>
        <PageHeader
          title="Gold key levels"
          subtitle="XAUUSD · daily, weekly, pivot and session levels"
          chip={<StatusChip state={state} />}
        />
        <Panel>
          {h1.error || d1.error ? (
            <ErrorNote>{h1.error ?? d1.error}</ErrorNote>
          ) : (
            <Loading label="Loading hourly and daily candles…" rows={5} />
          )}
        </Panel>
      </Page>
    );

  const { lv, today, prev, thisWeek, lastWeek, dAtr, piv, sessions } = data;
  const a = dAtr ?? (today.high - today.low || 1);
  const nearest = lv.reduce((b, l) => (Math.abs(l.price - price) < Math.abs(b.price - price) ? l : b), lv[0]);
  const sug = suggest(lv, price, side, a);
  const nameAt = (p: number) => lv.find((l) => Math.abs(l.price - p) < 1e-6)?.name;
  const base =
    draft ??
    (sug
      ? { entry: f2(sug.entry), stop: f2(sug.stop), exit1: f2(sug.exit1), exit2: sug.exit2 ? f2(sug.exit2) : "" }
      : { entry: "", stop: "", exit1: "", exit2: "" });
  const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(/,/g, "")));
  const e = num(base.entry),
    s = num(base.stop),
    x1 = num(base.exit1),
    x2 = num(base.exit2);
  const valid =
    e !== null &&
    s !== null &&
    x1 !== null &&
    [e, s, x1].every(Number.isFinite) &&
    (side === "long" ? s < e && x1 > e : s > e && x1 < e) &&
    (x2 === null || (Number.isFinite(x2) && (side === "long" ? x2 > e : x2 < e)));
  const risk = valid ? Math.abs(e! - s!) : null;
  const rr = (x: number | null) => (risk && x !== null ? Math.abs(x - e!) / risk : null);

  const save = () => {
    if (!valid) return;
    setMarks({ side, entry: e!, stop: s!, exit1: x1!, exit2: x2, savedAt: now });
    setDraft(null);
  };
  const range = today.high - today.low;

  return (
    <Page>
      <PageHeader
        title="Gold key levels"
        subtitle="XAUUSD · daily, weekly, pivot and session levels"
        chip={<StatusChip state={state} label={state === "live" ? h1.source : undefined} />}
      />
      <StatGrid>
        <Stat
          label="XAUUSD price"
          value={f2(price)}
          tone={live.change !== null ? (live.change >= 0 ? "up" : "down") : undefined}
          sub={
            live.change !== null
              ? `${signed(live.change)} (${signed(live.changePct ?? 0)}%) today`
              : "Waiting for a live price"
          }
        />
        <Stat label="Daily open" value={f2(today.open)} sub="Day opened 17:00 New York" />
        <Stat label="Weekly open" value={f2(thisWeek.open)} sub="Week opened Sunday 17:00 New York" />
        <Stat
          label="Daily ATR 14"
          value={dAtr ? `$${f2(dAtr)}` : "—"}
          sub={dAtr ? `Today has used ${Math.round((range / dAtr) * 100)}% of it` : "Needs 15 daily candles"}
        />
      </StatGrid>

      <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-6 @max-[1100px]:grid-cols-1">
        <Panel title="All levels, nearest to price in blue">
          <TableWrap>
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr>
                  <th className={th}>Level</th>
                  <th className={cn(th, "text-right")}>Price</th>
                  <th className={cn(th, "text-right")}>Distance $</th>
                  <th className={cn(th, "text-right")}>In daily ATR</th>
                  <th className={th}>Type</th>
                </tr>
              </thead>
              <tbody className="num">
                {lv.map((l, i) => (
                  <LevelRow
                    key={l.name}
                    l={l}
                    price={price}
                    a={a}
                    nearest={l === nearest}
                    priceRowBefore={l.price < price && (i === 0 || lv[i - 1].price >= price)}
                  />
                ))}
                {lv[lv.length - 1].price >= price && <PriceRow price={price} />}
              </tbody>
            </table>
          </TableWrap>
        </Panel>
        <Panel title="Price ladder · 1H">
          <Ladder candles={h1.candles.slice(-72)} lv={lv} price={price} a={a} marks={marks} />
          <Note>Levels within 1.6 daily ATR of price, over the last 72 hourly candles.</Note>
        </Panel>
      </div>

      <div className="grid grid-cols-3 gap-6 @max-[1100px]:grid-cols-2 @max-[720px]:grid-cols-1">
        <Panel title="Pivot points · classic">
          <table className="num w-full border-collapse text-[13px]">
            <thead>
              <tr>
                <th className={th}>Level</th>
                <th className={cn(th, "text-right")}>Price</th>
                <th className={cn(th, "text-right")}>From price</th>
              </tr>
            </thead>
            <tbody>
              {(["R3", "R2", "R1", "P", "S1", "S2", "S3"] as const).map((k) => (
                <tr key={k}>
                  <td className={td}>{k === "P" ? "Pivot" : k}</td>
                  <td className={cn(td, "text-right")}>{f2(piv[k])}</td>
                  <td className={cn(td, "text-right", piv[k] > price ? "text-up" : "text-down")}>
                    {signed(piv[k] - price)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Note>
            From the previous day: high {f2(prev.high)}, low {f2(prev.low)}, close {f2(prev.close)}.
          </Note>
        </Panel>
        <Panel title="Session highs and lows">
          <div className="grid gap-3">
            {sessions.map((x) => (
              <div key={x.id} className="rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2 text-[13px]">
                  <b className="font-medium">
                    {x.id === "asian" ? "Asian" : x.id === "london" ? "London" : "New York"} session
                  </b>
                  {x.w && (
                    <Chip tone={x.open ? "up" : "muted"}>
                      {x.open ? "Open now" : `Closed ${formatIstDay(x.w.end)}`}
                    </Chip>
                  )}
                </div>
                {x.r ? (
                  <dl className="num m-0 mt-2 grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <dt className="text-muted-foreground">High</dt>
                      <dd className="m-0 text-sm">{f2(x.r.high)}</dd>
                      <dd className="text-muted-foreground m-0">{signed(x.r.high - price)} from price</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Low</dt>
                      <dd className="m-0 text-sm">{f2(x.r.low)}</dd>
                      <dd className="text-muted-foreground m-0">{signed(x.r.low - price)} from price</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Range</dt>
                      <dd className="m-0 text-sm">${f2(x.r.high - x.r.low)}</dd>
                      <dd className="text-muted-foreground m-0">
                        {dAtr ? `${Math.round(((x.r.high - x.r.low) / dAtr) * 100)}% of daily ATR` : ""}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="text-muted-foreground m-0 mt-2 text-xs">No hourly candles for this session yet.</p>
                )}
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Day and week" className="@min-[720px]:@max-[1100px]:col-span-full">
          <div className="num grid grid-cols-2 gap-6 text-xs @min-[720px]:@max-[1100px]:grid-cols-4">
            {[
              ["PDH", prev.high, formatIstDay(prev.time * 1000)],
              ["PDL", prev.low, `Range $${f2(prev.high - prev.low)}`],
              ...(lastWeek
                ? ([
                    ["PWH", lastWeek.high, "Previous week"],
                    ["PWL", lastWeek.low, `Range $${f2(lastWeek.high - lastWeek.low)}`],
                  ] as const)
                : []),
            ].map(([k, v, sub]) => (
              <div key={k as string} className="rounded-lg border p-3">
                <div className="text-muted-foreground">{k}</div>
                <div className="mt-0.5 text-base">{f2(v as number)}</div>
                <div className="text-muted-foreground">{sub}</div>
              </div>
            ))}
          </div>
          <Note>
            This week so far: high {f2(thisWeek.high)}, low {f2(thisWeek.low)}.
            {lastWeek &&
              (price > lastWeek.high
                ? " Price is above last week's high."
                : price < lastWeek.low
                  ? " Price is below last week's low."
                  : " Price is inside last week's range.")}
          </Note>
        </Panel>
      </div>

      <Panel
        title="Mark entry, exit and stop-loss levels"
        right={
          <Seg
            label="Side"
            value={side}
            onChange={(v) => {
              setSide(v);
              setDraft(null);
            }}
            options={[
              { id: "long", label: "Long" },
              { id: "short", label: "Short" },
            ]}
          />
        }
      >
        <p className="text-muted-foreground m-0 mb-3 text-[13px]">
          Suggested from the table: entry at the nearest level on the pullback side, stop just past the next level, and
          targets at the next two levels the other way. Change any figure, then save to mark them on the ladder.
        </p>
        <div className="grid grid-cols-4 gap-6 @max-[900px]:grid-cols-2">
          {(
            [
              ["entry", "Entry", sug?.entry],
              ["stop", "Stop-loss", null],
              ["exit1", "Exit 1", sug?.exit1],
              ["exit2", "Exit 2 (optional)", sug?.exit2],
            ] as const
          ).map(([k, label, from]) => (
            <Field
              key={k}
              label={label}
              hint={
                !draft && from != null
                  ? `From ${nameAt(from) ?? "a level"}`
                  : k === "stop" && !draft && sug
                    ? "Just past the next level"
                    : undefined
              }
            >
              <input
                inputMode="decimal"
                className={inputCls}
                value={base[k]}
                onChange={(ev) => setDraft({ ...base, [k]: ev.target.value })}
              />
            </Field>
          ))}
        </div>
        <div className="num text-muted-foreground mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {valid ? (
            <>
              <span>Risk ${f2(risk!)} per ounce</span>
              <span>Exit 1 · 1 : {rr(x1)!.toFixed(1)}</span>
              {x2 !== null && <span>Exit 2 · 1 : {rr(x2)!.toFixed(1)}</span>}
              {dAtr && <span>Stop is {(risk! / dAtr).toFixed(2)} daily ATR</span>}
            </>
          ) : (
            <span className="text-down">
              {side === "long"
                ? "For a long, the stop goes below entry and exits above it."
                : "For a short, the stop goes above entry and exits below it."}
            </span>
          )}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!valid}
            onClick={save}
            className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-50"
          >
            Save marks
          </button>
          <button type="button" onClick={() => setDraft(null)} className="min-h-10 rounded-lg border px-4 text-sm">
            Use suggested
          </button>
          <button
            type="button"
            disabled={!marks}
            onClick={() => setMarks(null)}
            className="min-h-10 rounded-lg border px-4 text-sm disabled:opacity-50"
          >
            Clear marks
          </button>
        </div>
        <Note>
          {marks
            ? `Saved ${marks.side} marks at ${formatIstTime(marks.savedAt)} IST on ${formatIstDay(marks.savedAt)}: entry ${f2(marks.entry)}, stop ${f2(marks.stop)}, exit ${f2(marks.exit1)}${marks.exit2 ? ` and ${f2(marks.exit2)}` : ""}.`
            : "Nothing saved yet."}{" "}
          Marks stay on this device and place no orders.
        </Note>
      </Panel>
    </Page>
  );
}

function PriceRow({ price }: { price: number }) {
  return (
    <tr className="bg-primary/8">
      <td className={cn(td, "text-primary font-medium")}>Price now</td>
      <td className={cn(td, "text-primary text-right font-medium")}>{f2(price)}</td>
      <td className={td} />
      <td className={td} />
      <td className={cn(td, "text-muted-foreground")}>Live</td>
    </tr>
  );
}

function LevelRow({
  l,
  price,
  a,
  nearest,
  priceRowBefore,
}: {
  l: Level;
  price: number;
  a: number;
  nearest: boolean;
  priceRowBefore: boolean;
}) {
  const d = l.price - price;
  return (
    <>
      {priceRowBefore && <PriceRow price={price} />}
      <tr className={cn(nearest && "text-primary")}>
        <td className={cn(td, "font-sans")}>{l.name}</td>
        <td className={cn(td, "text-right")}>{f2(l.price)}</td>
        <td className={cn(td, "text-right", !nearest && (d > 0 ? "text-up" : "text-down"))}>{signed(d)}</td>
        <td className={cn(td, "text-right")}>{signed(d / a)}</td>
        <td className={cn(td, "text-muted-foreground font-sans whitespace-nowrap")}>{l.type}</td>
      </tr>
    </>
  );
}

/** Hourly candles with the levels near price drawn across them; labels sit in a right-hand gutter. */
function Ladder({
  candles,
  lv,
  price,
  a,
  marks,
}: {
  candles: Candle[];
  lv: Level[];
  price: number;
  a: number;
  marks: Marks | null;
}) {
  const near = lv.filter((l) => Math.abs(l.price - price) <= a * 1.6);
  const markLines = marks
    ? [
        { p: marks.entry, label: "ENTRY", cls: "text-primary", stroke: "var(--color-primary)" },
        { p: marks.stop, label: "STOP", cls: "text-down", stroke: "var(--color-down)" },
        { p: marks.exit1, label: "EXIT 1", cls: "text-up", stroke: "var(--color-up)" },
        ...(marks.exit2 !== null
          ? [{ p: marks.exit2, label: "EXIT 2", cls: "text-up", stroke: "var(--color-up)" }]
          : []),
      ]
    : [];
  if (!candles.length) return <Empty>No hourly candles yet.</Empty>;
  const vals = [
    ...candles.flatMap((c) => [c.high, c.low]),
    ...near.map((l) => l.price),
    ...markLines.map((m) => m.p),
    price,
  ];
  const hi = Math.max(...vals);
  const lo = Math.min(...vals);
  const pad = (hi - lo) * 0.04 || 1;
  const top = hi + pad;
  const bot = lo - pad;
  const y = (p: number) => ((top - p) / (top - bot)) * 100;
  const n = candles.length;
  const w = 100 / n;

  // spread the labels so they don't overlap: at least 4.2% of the height apart
  const labels = [
    ...near.map((l) => ({ p: l.price, label: l.short, cls: l.price > price ? "text-up" : "text-down" })),
    ...markLines,
    { p: price, label: f2(price), cls: "bg-primary text-primary-foreground rounded px-1" },
  ].sort((x, z) => z.p - x.p);
  const placed: number[] = [];
  for (const l of labels) {
    const want = y(l.p);
    const prev = placed[placed.length - 1];
    placed.push(prev !== undefined && want - prev < 4.2 ? prev + 4.2 : want);
  }
  // if the spread ran off the bottom, push everything back up
  const over = (placed[placed.length - 1] ?? 0) - 98;
  if (over > 0)
    for (let i = placed.length - 1, floor = 98; i >= 0; i--, floor -= 4.2) placed[i] = Math.min(placed[i], floor);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((k) => bot + (top - bot) * k);
  const times = [0, Math.floor(n / 3), Math.floor((2 * n) / 3), n - 1];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_62px] gap-1.5">
      <div className="relative h-[420px] @max-[640px]:h-[340px]">
        <svg
          className="absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label="Hourly candles with key levels"
        >
          {near.map((l) => (
            <line
              key={l.name}
              x1="0"
              x2="100"
              y1={y(l.price)}
              y2={y(l.price)}
              stroke={l.price > price ? "var(--color-up)" : "var(--color-down)"}
              strokeOpacity="0.45"
              strokeDasharray="2 2"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {markLines.map((m) => (
            <line
              key={m.label}
              x1="0"
              x2="100"
              y1={y(m.p)}
              y2={y(m.p)}
              stroke={m.stroke}
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {candles.map((c, i) => {
            const up = c.close >= c.open;
            const col = up ? "var(--color-up)" : "var(--color-down)";
            const x = i * w + w / 2;
            return (
              <g key={c.time}>
                <line x1={x} x2={x} y1={y(c.high)} y2={y(c.low)} stroke={col} vectorEffect="non-scaling-stroke" />
                <rect
                  x={i * w + w * 0.18}
                  width={w * 0.64}
                  y={y(Math.max(c.open, c.close))}
                  height={Math.max(0.25, Math.abs(y(c.open) - y(c.close)))}
                  fill={col}
                />
              </g>
            );
          })}
          <line
            x1="0"
            x2="100"
            y1={y(price)}
            y2={y(price)}
            stroke="var(--color-primary)"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {ticks.map((t) => (
          <span
            key={t}
            className="num text-muted-foreground bg-card/80 absolute left-1 -translate-y-1/2 rounded px-0.5 text-[11px]"
            style={{ top: `${y(t)}%` }}
          >
            {f2(t)}
          </span>
        ))}
        <div className="text-muted-foreground absolute right-0 -bottom-5 left-0 flex justify-between text-[11px]">
          {times.map((i) => (
            <span key={i}>
              {formatIstDay(candles[i].time * 1000).replace(/^\w+ /, "")} {formatIstTime(candles[i].time * 1000)}
            </span>
          ))}
        </div>
      </div>
      <div className="relative h-[420px] @max-[640px]:h-[340px]">
        {labels.map((l, i) => (
          <span
            key={l.label + l.p}
            className={cn("num absolute left-0 -translate-y-1/2 text-[11px] font-medium whitespace-nowrap", l.cls)}
            style={{ top: `${Math.min(placed[i], 99)}%` }}
          >
            {l.label}
          </span>
        ))}
      </div>
      <div className="h-4" />
    </div>
  );
}
