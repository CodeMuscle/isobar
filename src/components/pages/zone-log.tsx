"use client";

import { useEffect, useState } from "react";
import {
  Chip,
  Empty,
  Field,
  inputCls,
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
import { formatNumber } from "@/lib/format";
import { IST_OFFSET_MS, formatIstDay, formatIstTime, istFields } from "@/lib/time";
import { cn } from "@/lib/utils";
import {
  EMPTY_ZONE_LOG,
  trackAll,
  zoneLogSchema,
  zoneStats,
  zoneStatus,
  type Zone,
  type ZoneStatus,
} from "@/lib/zones";

export const ZONE_LOG_KEY = "isobar.zone-log.v1";
const zoneLogStore = localStore(ZONE_LOG_KEY, zoneLogSchema, EMPTY_ZONE_LOG);

const f2 = (v: number) => formatNumber(v, 2);
const pad = (n: number) => String(n).padStart(2, "0");
const STATUS: Record<ZoneStatus, { label: string; tone: string }> = {
  waiting: { label: "Waiting to leave", tone: "text-muted-foreground" },
  left: { label: "Away, waiting", tone: "text-amber" },
  returned: { label: "Returned", tone: "text-up" },
  expired: { label: "Not returned", tone: "text-down" },
};

/** "2026-12-28" and "10:30" in IST to epoch ms. */
function istToMs(date: string, time: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) return null;
  return Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]) - IST_OFFSET_MS;
}
function istInputs(ms: number) {
  const f = istFields(ms);
  return {
    date: `${f.getUTCFullYear()}-${pad(f.getUTCMonth() + 1)}-${pad(f.getUTCDate())}`,
    time: `${pad(f.getUTCHours())}:${pad(f.getUTCMinutes())}`,
  };
}
const wallClock = () => Date.now();
const hours = (h: number) => (h < 48 ? `${formatNumber(h, 1)} h` : `${formatNumber(h / 24, 1)} days`);

export function ZoneLog() {
  const now = useNow();
  const live = useLive("XAUUSD");
  const h1 = useHistory("XAUUSD", "1h");
  const d1 = useHistory("XAUUSD", "1d");
  const [log, setLog] = zoneLogStore.use();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [form, setForm] = useState({ date: "", time: "", low: "", high: "", size: "200", note: "" });
  const [err, setErr] = useState<string | null>(null);

  // Check every zone against the bars whenever new bars arrive.
  const lastH1 = h1.candles[h1.candles.length - 1]?.time ?? 0;
  useEffect(() => {
    if (!h1.loaded || !d1.loaded) return;
    zoneLogStore.set((l) => trackAll(l, h1.candles, d1.candles, wallClock()));
  }, [h1.loaded, d1.loaded, lastH1, log.zones.length, log.expiryDays]); // eslint-disable-line react-hooks/exhaustive-deps

  const price = live.price ?? h1.candles[h1.candles.length - 1]?.close ?? null;
  const when = form.date && form.time ? form : now ? istInputs(now) : { date: "", time: "" };
  const stats = now ? zoneStats(log, now) : [];
  const all = stats[0];

  const add = () => {
    const at = istToMs(when.date, when.time);
    const lo = Number(form.low.replace(/,/g, ""));
    const hiRaw = form.high.trim() === "" ? form.low : form.high;
    const hi = Number(hiRaw.replace(/,/g, ""));
    const size = Number(form.size || "0");
    if (at === null) return setErr("Enter the date and time you marked the zone (IST).");
    if (at > wallClock() + 6e4) return setErr("That time is in the future.");
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo <= 0 || hi <= 0)
      return setErr("Enter the zone's price, or its low and high.");
    if (!Number.isFinite(size) || size < 0) return setErr("Size must be a number, such as 100, 200 or 500.");
    const zone: Zone = {
      id: crypto.randomUUID(),
      markedAt: at,
      side,
      low: Math.min(lo, hi),
      high: Math.max(lo, hi),
      size,
      note: form.note.trim().slice(0, 200),
      leftAt: null,
      returnedAt: null,
      checkedTo: 0,
    };
    setLog((l) => ({ ...l, zones: [zone, ...l.zones] }));
    setForm((f) => ({ ...f, low: "", high: "", note: "" }));
    setErr(null);
  };
  const remove = (id: string) => setLog((l) => ({ ...l, zones: l.zones.filter((z) => z.id !== id) }));

  return (
    <Page>
      <PageHeader
        title="Zone log"
        subtitle="Zones you mark by hand, and whether gold came back to them"
        chip={<StatusChip state={h1.loaded ? live.state : h1.state} />}
      />
      <StatGrid>
        <Stat label="Zones logged" value={String(log.zones.length)} sub={all ? `${all.open} still open` : "None yet"} />
        <Stat
          label="Return rate"
          value={all?.rate != null ? `${Math.round(all.rate * 100)}%` : "—"}
          sub={
            all && all.returned + all.expired
              ? `${all.returned} of ${all.returned + all.expired} settled zones`
              : "Counts once zones return or expire"
          }
          tone={all?.rate != null ? "blue" : undefined}
          testId="zone-rate"
        />
        <Stat
          label="Median time to return"
          value={all?.medianHours != null ? hours(all.medianHours) : "—"}
          sub="From leaving the zone to touching it again"
        />
        <Stat
          label="XAUUSD price"
          value={price !== null ? f2(price) : "—"}
          sub={`Not returned after ${log.expiryDays} days`}
        />
      </StatGrid>

      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] gap-6 @max-[1100px]:grid-cols-1">
        <Panel title="Mark a zone">
          <div className="grid gap-4">
            <Seg
              label="Side"
              value={side}
              onChange={setSide}
              options={[
                { id: "buy", label: "Buy zone (below price)" },
                { id: "sell", label: "Sell zone (above price)" },
              ]}
            />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Date marked (IST)">
                <input
                  type="date"
                  className={inputCls}
                  value={when.date}
                  onChange={(e) => setForm((f) => ({ ...f, date: e.target.value, time: f.time || when.time }))}
                />
              </Field>
              <Field label="Time (IST)">
                <input
                  type="time"
                  className={inputCls}
                  value={when.time}
                  onChange={(e) => setForm((f) => ({ ...f, time: e.target.value, date: f.date || when.date }))}
                />
              </Field>
              <Field label="Zone low (or price)">
                <input
                  inputMode="decimal"
                  className={inputCls}
                  value={form.low}
                  placeholder={price !== null ? f2(price) : ""}
                  onChange={(e) => setForm((f) => ({ ...f, low: e.target.value }))}
                />
              </Field>
              <Field label="Zone high" hint="Leave empty for a single price">
                <input
                  inputMode="decimal"
                  className={inputCls}
                  value={form.high}
                  onChange={(e) => setForm((f) => ({ ...f, high: e.target.value }))}
                />
              </Field>
              <Field label="Size" hint="As reported, e.g. 100, 200, 500">
                <input
                  inputMode="numeric"
                  className={inputCls}
                  value={form.size}
                  onChange={(e) => setForm((f) => ({ ...f, size: e.target.value }))}
                />
              </Field>
              <Field label="Note">
                <input
                  className={cn(inputCls, "font-sans")}
                  maxLength={200}
                  value={form.note}
                  placeholder="Source, session…"
                  onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                />
              </Field>
            </div>
            <button
              type="button"
              onClick={add}
              className="bg-primary text-primary-foreground min-h-10 justify-self-start rounded-lg px-4 text-sm font-medium"
            >
              Add zone
            </button>
            {err && (
              <p role="alert" className="text-down m-0 text-[13px]">
                {err}
              </p>
            )}
            <Field label="Count as not returned after">
              <select
                className={inputCls}
                value={log.expiryDays}
                onChange={(e) => setLog((l) => ({ ...l, expiryDays: Number(e.target.value) }))}
              >
                {[3, 5, 10, 20, 30].map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Note>
            Isobar can&apos;t see futures order flow, so it can&apos;t find iceberg orders itself: you mark the zones. A
            zone counts as returned once price has closed beyond it (above a buy zone, below a sell zone) and later
            trades back into it. Checked on 1H bars, and daily bars further back. This measures returns, not trade wins.
          </Note>
        </Panel>

        <div className="grid content-start gap-6">
          {stats.length > 1 && (
            <Panel title="By size">
              <TableWrap>
                <table className="num w-full border-collapse text-[13px]">
                  <thead>
                    <tr>
                      <th className={th}>Size</th>
                      <th className={cn(th, "text-right")}>Zones</th>
                      <th className={cn(th, "text-right")}>Returned</th>
                      <th className={cn(th, "text-right")}>Not returned</th>
                      <th className={cn(th, "text-right")}>Rate</th>
                      <th className={cn(th, "text-right")}>Median time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.map((s) => (
                      <tr key={s.bucket}>
                        <td className={td}>{s.bucket}</td>
                        <td className={cn(td, "text-right")}>{s.total}</td>
                        <td className={cn(td, "text-right")}>{s.returned}</td>
                        <td className={cn(td, "text-right")}>{s.expired}</td>
                        <td className={cn(td, "text-right")}>
                          {s.rate != null ? `${Math.round(s.rate * 100)}%` : "—"}
                        </td>
                        <td className={cn(td, "text-right")}>{s.medianHours != null ? hours(s.medianHours) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Panel>
          )}
          <Panel title="Zones" right={<Chip>{log.zones.length}</Chip>}>
            {log.zones.length === 0 ? (
              <Empty>No zones yet. Mark one on the left.</Empty>
            ) : (
              <ul className="m-0 grid list-none gap-0 p-0" data-testid="zone-list">
                {log.zones.map((z) => {
                  const st = STATUS[zoneStatus(z, log.expiryDays, now)];
                  const dist = price !== null ? (z.side === "buy" ? price - z.high : z.low - price) : null;
                  return (
                    <li
                      key={z.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 border-b py-3 last:border-b-0"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                          <span className={z.side === "buy" ? "text-up font-medium" : "text-down font-medium"}>
                            {z.side === "buy" ? "Buy" : "Sell"}
                          </span>
                          <span className="num">{z.low === z.high ? f2(z.low) : `${f2(z.low)}–${f2(z.high)}`}</span>
                          <span className="text-muted-foreground num text-xs">size {formatNumber(z.size, 0)}</span>
                        </div>
                        <div className="text-muted-foreground mt-0.5 text-xs">
                          Marked {formatIstDay(z.markedAt)} {formatIstTime(z.markedAt)}
                          {z.returnedAt !== null &&
                            ` · back ${formatIstDay(z.returnedAt)} ${formatIstTime(z.returnedAt)}, after ${hours((z.returnedAt - (z.leftAt ?? z.markedAt)) / 36e5)}`}
                          {z.returnedAt === null && dist !== null && ` · ${f2(Math.abs(dist))} away`}
                          {z.note && ` · ${z.note}`}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={cn("text-xs whitespace-nowrap", st.tone)}>{st.label}</span>
                        <button
                          type="button"
                          aria-label={`Delete zone ${f2(z.low)}`}
                          onClick={() => remove(z.id)}
                          className="text-muted-foreground hover:text-foreground grid size-10 place-items-center rounded-lg"
                        >
                          ×
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </Page>
  );
}
