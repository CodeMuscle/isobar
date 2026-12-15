"use client";

import { useMemo, useState } from "react";
import { Chip, Page, PageHeader, Panel, Seg, TableWrap, td, th } from "@/components/shell/page";
import { useCalendar } from "@/hooks/use-calendar";
import { useHistory } from "@/hooks/use-history";
import { useNow } from "@/hooks/use-now";
import { rangeByIstHour, SESSION_NAMES, sessionStats, windowsOf, type SessionId } from "@/lib/analysis";
import { formatNumber } from "@/lib/format";
import { cfdMarketOpen } from "@/lib/market-hours";
import { tzOffsetMs } from "@/lib/sessions";
import { formatIstDay, formatIstTime, pad2, splitDuration } from "@/lib/time";
import { cn } from "@/lib/utils";

const CLOCKS = [
  { label: "UTC", tz: "UTC" },
  { label: "India · IST", tz: "Asia/Kolkata" },
  { label: "London", tz: "Europe/London" },
  { label: "New York", tz: "America/New_York" },
  { label: "Tokyo", tz: "Asia/Tokyo" },
];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const IDS: SessionId[] = ["asian", "london", "newyork", "overlap"];
const COLOR: Record<SessionId, string> = {
  asian: "var(--primary)",
  london: "var(--amber)",
  newyork: "var(--up)",
  overlap: "var(--violet)",
};
const LOCAL: Record<SessionId, { tz: string; name: string } | null> = {
  asian: { tz: "Asia/Tokyo", name: "Tokyo" },
  london: { tz: "Europe/London", name: "London" },
  newyork: { tz: "America/New_York", name: "New York" },
  overlap: null,
};

function wall(ms: number, tz: string) {
  const d = new Date(ms + tzOffsetMs(ms, tz));
  return {
    time: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`,
    secs: pad2(d.getUTCSeconds()),
    date: `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`,
    minute: d.getUTCHours() * 60 + d.getUTCMinutes(),
  };
}
const hm = (ms: number, tz: string) => wall(ms, tz).time;
const dur = (ms: number) => {
  const d = splitDuration(ms);
  return d.days
    ? `${d.days}d ${d.hours}h ${d.minutes}m`
    : d.hours
      ? `${d.hours}h ${pad2(d.minutes)}m ${pad2(d.seconds)}s`
      : `${d.minutes}m ${pad2(d.seconds)}s`;
};

export function SessionClock() {
  const now = useNow();
  const h1 = useHistory("XAUUSD", "1h", false);
  const cal = useCalendar();
  const [len, setLen] = useState<"2" | "3" | "4">("4");
  const [axis, setAxis] = useState<"ist" | "utc">("ist");
  const [asked, setAsked] = useState(false);
  const c = h1.candles;
  const days = c.length ? Math.round((c[c.length - 1].time - c[0].time) / 86400) : 0;
  const byHour = useMemo(() => rangeByIstHour(c), [c]);
  // Session maths refreshes once a minute; the countdowns below tick every second.
  const minute = Math.floor(now / 60_000);
  const stats = useMemo(
    () => (minute ? Object.fromEntries(IDS.map((id) => [id, sessionStats(c, id, minute * 60_000 + 59_999)])) : {}),
    [c, minute],
  ) as Record<string, ReturnType<typeof sessionStats>>;
  const open = now ? cfdMarketOpen(now) : false;

  // The busiest stretch of `len` hours, by average hourly range, in IST.
  const best = useMemo(() => {
    const L = Number(len);
    if (byHour.every((v) => v === null)) return null;
    let bestStart = 0;
    let bestAvg = -1;
    for (let s = 0; s < 24; s++) {
      let sum = 0;
      let n = 0;
      for (let k = 0; k < L; k++) {
        const v = byHour[(s + k) % 24];
        if (v !== null) {
          sum += v;
          n++;
        }
      }
      if (n && sum / n > bestAvg) {
        bestAvg = sum / n;
        bestStart = s;
      }
    }
    const valid = byHour.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v !== null);
    const quiet = valid.reduce((a, b) => (b.v < a.v ? b : a), valid[0]);
    return { start: bestStart, len: L, avg: bestAvg, quiet };
  }, [byHour, len]);

  const asianAvg = stats.asian?.avgHourly ?? null;
  const nextWindow = (() => {
    const now = minute * 60_000;
    if (!best || !now) return null;
    const istMid = Math.floor((now + 19_800_000) / 864e5) * 864e5 - 19_800_000;
    for (let d = 0; d < 8; d++) {
      const start = istMid + d * 864e5 + best.start * 3_600_000;
      const end = start + best.len * 3_600_000;
      const wd = new Date(start + 19_800_000).getUTCDay();
      if (end > now && wd !== 0 && wd !== 6) return { start, end };
    }
    return null;
  })();
  const evIn = nextWindow
    ? (cal.data?.events ?? []).find(
        (e) =>
          e.impact === "high" &&
          e.currency === "USD" &&
          e.time >= nextWindow.start &&
          e.time < nextWindow.end + 3 * 864e5 &&
          inDailyWindow(e.time, best!.start, best!.len),
      )
    : undefined;

  const istLabel = (h: number) => `${pad2(Math.floor(((h % 24) + 24) % 24))}:00`;
  const sessName = best ? namesForWindow(best.start, best.len) : "";

  return (
    <Page>
      <PageHeader
        title="Gold session clock"
        subtitle="XAUUSD trading sessions"
        chip={<Chip tone={open ? "up" : "muted"}>{open ? "Gold market open" : "Gold market closed"}</Chip>}
      />
      <section
        className="grid grid-cols-5 gap-3 @max-[900px]:grid-cols-3 @max-[560px]:grid-cols-2"
        aria-label="Current time in UTC, India and the main trading cities"
      >
        {CLOCKS.map((k) => {
          const w = now ? wall(now, k.tz) : null;
          return (
            <div
              key={k.tz}
              className={cn("bg-card rounded-xl border px-4 py-3", k.tz === "Asia/Kolkata" && "border-primary/40")}
            >
              <div className="text-muted-foreground text-xs font-medium">{k.label}</div>
              <div className="num mt-1 text-[22px] font-medium" suppressHydrationWarning>
                {w ? (
                  <>
                    {w.time}
                    <span className="text-muted-foreground text-sm">:{w.secs}</span>
                  </>
                ) : (
                  "--:--"
                )}
              </div>
              <div className="text-muted-foreground text-xs">{w?.date ?? ""}</div>
            </div>
          );
        })}
      </section>

      <Panel
        title="Preferred trading window"
        right={
          <>
            <Seg
              label="Window length"
              value={len}
              options={[
                { id: "2", label: "2h" },
                { id: "3", label: "3h" },
                { id: "4", label: "4h" },
              ]}
              onChange={setLen}
            />
            <button
              type="button"
              onClick={() => setAsked(true)}
              disabled={!best}
              className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-50"
            >
              Identify preferred trading window
            </button>
          </>
        }
      >
        <p className="text-muted-foreground m-0 text-[13px]">
          The busiest stretch of the gold day, from {days ? `${days} days` : "the"} of live hourly candles.
        </p>
        {asked && best && (
          <div className="mt-3 grid gap-2" aria-live="polite">
            <div className="num text-2xl font-medium">
              {istLabel(best.start)} – {istLabel(best.start + best.len)} IST
            </div>
            <div className="text-muted-foreground text-[13px]">
              {sessName} · {istLabel(best.start - 5.5)} – {istLabel(best.start + best.len - 5.5)} UTC
            </div>
            {nextWindow && now && (
              <p className="m-0 text-[13px]">
                {nextWindow.start <= now
                  ? `In the window now · ends in ${dur(nextWindow.end - now)}`
                  : `Next window opens in ${dur(nextWindow.start - now)} · ${formatIstDay(nextWindow.start)}, ${formatIstTime(nextWindow.start)} IST`}
              </p>
            )}
            <ul className="m-0 grid gap-1 pl-4 text-[13px]">
              <li>
                Average hourly range of {formatNumber(best.avg)} over the last {days} days
                {asianAvg ? `, ${(best.avg / asianAvg).toFixed(1)}× the Asian session's ${formatNumber(asianAvg)}` : ""}
                .
              </li>
              {sessName.includes("overlap") && (
                <li>London and New York are both open, so volume is deepest and spreads are usually tightest.</li>
              )}
              {evIn && (
                <li>
                  {evIn.currency} {evIn.title} lands inside this window on {formatIstDay(evIn.time)},{" "}
                  {formatIstTime(evIn.time)} IST, so expect sharper moves and wider spreads that day.
                </li>
              )}
              {best.quiet && (
                <li>
                  The quietest hour is {istLabel(best.quiet.i)} IST, with an average range of{" "}
                  {formatNumber(best.quiet.v)}, which suits waiting rather than breakouts.
                </li>
              )}
            </ul>
          </div>
        )}
      </Panel>

      <Panel
        title="Session timeline"
        right={
          <Seg
            label="Timeline time zone"
            value={axis}
            options={[
              { id: "ist", label: "IST" },
              { id: "utc", label: "UTC" },
            ]}
            onChange={setAxis}
          />
        }
      >
        <Timeline now={now} axis={axis} band={asked && best ? best : null} />
        {now > 0 && !open && (
          <p className="text-muted-foreground m-0 mt-2 text-xs">
            Gold is closed for the weekend, so the bars show the next trading day.
          </p>
        )}
        <p className="text-muted-foreground m-0 mt-2 text-xs">Shaded band: preferred window. Vertical line: now.</p>
      </Panel>

      <div className="grid grid-cols-4 gap-3 @max-[1100px]:grid-cols-2 @max-[560px]:grid-cols-1">
        {IDS.map((id) => {
          const s = stats[id];
          const isOpen = Boolean(s?.current) && open;
          const ref = s?.current ?? s?.next;
          const loc = LOCAL[id];
          return (
            <section key={id} className={cn("bg-card rounded-xl border px-4 py-3.5", isOpen && "border-up/40")}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="m-0 text-sm font-medium">{SESSION_NAMES[id]}</h3>
                <Chip tone={isOpen ? "up" : "muted"}>{isOpen ? "Open" : "Closed"}</Chip>
              </div>
              {ref && (
                <p className="text-muted-foreground num m-0 mt-1.5 flex flex-wrap gap-x-3 text-[11px]">
                  <span className="whitespace-nowrap">
                    IST {hm(ref.start, "Asia/Kolkata")}–{hm(ref.end, "Asia/Kolkata")}
                  </span>
                  <span className="whitespace-nowrap">
                    UTC {hm(ref.start, "UTC")}–{hm(ref.end, "UTC")}
                  </span>
                  {loc && (
                    <span className="whitespace-nowrap">
                      {loc.name} {hm(ref.start, loc.tz)}–{hm(ref.end, loc.tz)}
                    </span>
                  )}
                </p>
              )}
              <div className="mt-2.5 text-xs">
                <span className="text-muted-foreground">{isOpen ? "Closes in" : "Opens in"}</span>
                <div className="num text-lg font-medium" suppressHydrationWarning>
                  {now && (isOpen ? s?.current && dur(s.current.end - now) : s?.next && dur(s.next.start - now))}
                </div>
                {!isOpen && s?.next && (
                  <div className="text-muted-foreground">
                    {formatIstDay(s.next.start)}, {formatIstTime(s.next.start)} IST
                  </div>
                )}
              </div>
              <div className="text-muted-foreground mt-2.5 text-[11px]">
                {isOpen
                  ? "This session so far"
                  : s?.last
                    ? `Last session, ${formatIstDay(s.last.w.start)}`
                    : "No session in the data yet"}
              </div>
              {(() => {
                const r = isOpen ? s?.currentRange : s?.last?.r;
                return (
                  <dl className="num m-0 mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    <div>
                      <dt className="text-muted-foreground">High</dt>
                      <dd className="m-0">{r ? formatNumber(r.high) : "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Low</dt>
                      <dd className="m-0">{r ? formatNumber(r.low) : "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Range</dt>
                      <dd className="m-0">{r ? formatNumber(r.high - r.low) : "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">{s?.samples ?? 0}-day avg range</dt>
                      <dd className="m-0">{s?.avgRange ? formatNumber(s.avgRange) : "—"}</dd>
                    </div>
                  </dl>
                );
              })()}
            </section>
          );
        })}
      </div>

      <Panel title="Historical session volatility" right={<Chip tone="blue">Live data · {days} days</Chip>}>
        <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-5 @max-[900px]:grid-cols-1">
          <div>
            <h4 className="text-muted-foreground m-0 mb-2 text-xs font-medium">Average range by hour (IST)</h4>
            <HourBars values={byHour} band={asked && best ? best : null} />
          </div>
          <div>
            <h4 className="text-muted-foreground m-0 mb-2 text-xs font-medium">By session</h4>
            <TableWrap>
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className={th}>Session</th>
                    <th className={cn(th, "text-right")}>Avg session range</th>
                    <th className={cn(th, "text-right")}>Avg hourly range</th>
                    <th className={cn(th, "text-right")}>vs Asian</th>
                  </tr>
                </thead>
                <tbody>
                  {IDS.map((id) => {
                    const s = stats[id];
                    return (
                      <tr key={id}>
                        <td className={td}>{SESSION_NAMES[id]}</td>
                        <td className={cn(td, "num text-right")}>{s?.avgRange ? formatNumber(s.avgRange) : "—"}</td>
                        <td className={cn(td, "num text-right")}>{s?.avgHourly ? formatNumber(s.avgHourly) : "—"}</td>
                        <td className={cn(td, "num text-right")}>
                          {s?.avgHourly && asianAvg ? `${(s.avgHourly / asianAvg).toFixed(1)}×` : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          </div>
        </div>
      </Panel>
    </Page>
  );
}

function inDailyWindow(ms: number, startIst: number, len: number) {
  const h = ((ms + 19_800_000) % 864e5) / 3_600_000;
  const end = startIst + len;
  return end <= 24 ? h >= startIst && h < end : h >= startIst || h < end - 24;
}

function namesForWindow(startIst: number, len: number) {
  // Sample the window's middle on a weekday to name the sessions it covers.
  const base = Date.UTC(2026, 0, 14) - 19_800_000; // a Wednesday, IST midnight
  const mid = base + (startIst + len / 2) * 3_600_000;
  const inS = (id: SessionId) => windowsOf(id, mid - 864e5, mid + 864e5).some((w) => mid >= w.start && mid < w.end);
  if (inS("overlap")) return "London–New York overlap";
  return (
    (["london", "newyork", "asian"] as SessionId[])
      .filter(inS)
      .map((i) => SESSION_NAMES[i])
      .join(" + ") || "Between sessions"
  );
}

function Timeline({
  now,
  axis,
  band,
}: {
  now: number;
  axis: "ist" | "utc";
  band: { start: number; len: number } | null;
}) {
  const shift = axis === "ist" ? 19_800_000 : 0;
  const ref = now || Date.UTC(2026, 0, 14, 12);
  // Show the current (or next) trading day's bars on a 24h axis starting at local midnight.
  let day = Math.floor((ref + shift) / 864e5) * 864e5 - shift;
  const wd = new Date(day + shift).getUTCDay();
  if (wd === 6) day += 2 * 864e5;
  if (wd === 0) day += 864e5;
  const rows = IDS.map((id) => ({
    id,
    wins: windowsOf(id, day - 864e5, day + 2 * 864e5)
      .map((w) => ({ s: Math.max(w.start, day), e: Math.min(w.end, day + 864e5) }))
      .filter((w) => w.e > w.s),
  }));
  const pct = (t: number) => ((t - day) / 864e5) * 100;
  const nowPct = now ? pct(now) : -1;
  const bandStart = band ? (band.start - (axis === "ist" ? 0 : 5.5) + 24) % 24 : 0;
  return (
    <div className="relative">
      <div className="grid gap-2">
        {rows.map((r) => (
          <div key={r.id} className="grid grid-cols-[96px_1fr] items-center gap-3 @max-[560px]:grid-cols-[64px_1fr]">
            <span className="text-muted-foreground truncate text-xs">
              {SESSION_NAMES[r.id].replace(" session", "").replace("London–New York ", "")}
            </span>
            <div className="bg-muted relative h-5 rounded-lg">
              {r.wins.map((w) => (
                <div
                  key={w.s}
                  className="absolute inset-y-0 rounded-lg"
                  style={{
                    left: `${pct(w.s)}%`,
                    width: `${pct(w.e) - pct(w.s)}%`,
                    background: `color-mix(in srgb, ${COLOR[r.id]} 80%, transparent)`,
                  }}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="pointer-events-none absolute inset-y-0 right-0 left-[108px] @max-[560px]:left-[76px]">
        {band &&
          [0, -24].map((o) => (
            <div
              key={o}
              className="bg-foreground/8 absolute inset-y-0"
              style={{ left: `${((bandStart + o) / 24) * 100}%`, width: `${(band.len / 24) * 100}%` }}
            />
          ))}
        {nowPct >= 0 && nowPct <= 100 && (
          <div className="bg-foreground absolute inset-y-0 w-0.5" style={{ left: `${nowPct}%` }} />
        )}
      </div>
      <div className="num text-muted-foreground mt-1.5 ml-[108px] flex justify-between text-[10px] @max-[560px]:ml-[76px]">
        {[0, 6, 12, 18, 24].map((h) => (
          <span key={h}>{pad2(h)}:00</span>
        ))}
      </div>
    </div>
  );
}

function HourBars({ values, band }: { values: (number | null)[]; band: { start: number; len: number } | null }) {
  const max = Math.max(...values.map((v) => v ?? 0), 1e-9);
  const inBand = (h: number) => band !== null && (h - band.start + 24) % 24 < band.len;
  return (
    <div>
      <div className="flex h-36 items-end gap-[3px]" role="img" aria-label="Average hourly range by IST hour">
        {values.map((v, h) => (
          <div key={h} className="flex-1" title={`${pad2(h)}:00 IST · ${v === null ? "no data" : formatNumber(v)}`}>
            <div
              className={cn("rounded-t-[3px]", inBand(h) ? "bg-primary" : "bg-strong-border")}
              style={{ height: `${v === null ? 0 : (v / max) * 136}px` }}
            />
          </div>
        ))}
      </div>
      <div className="num text-muted-foreground mt-1 flex justify-between text-[10px]">
        {[0, 6, 12, 18, 23].map((h) => (
          <span key={h}>{pad2(h)}:00</span>
        ))}
      </div>
    </div>
  );
}
