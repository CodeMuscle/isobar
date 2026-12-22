"use client";

import { cn } from "@/lib/utils";
import { formatIstDay } from "@/lib/time";

export interface Series {
  label: string;
  values: (number | null)[];
  color: string;
  dashed?: boolean;
  width?: number;
}
export interface HLine {
  value: number;
  label: string;
  tone: "up" | "down" | "muted" | "primary";
}

const TONE = {
  up: ["var(--color-up)", "text-up"],
  down: ["var(--color-down)", "text-down"],
  muted: ["var(--color-muted-foreground)", "text-muted-foreground"],
  primary: ["var(--color-primary)", "text-primary"],
} as const;

/**
 * A small line chart in SVG: lines stretch to the box, while labels are HTML so they stay
 * readable at any width. `times` are epoch seconds, one per value.
 */
export function LineChart({
  times,
  series,
  hlines = [],
  fmt,
  height = 300,
  zero = false,
  last,
  className,
  label,
  xLabel,
}: {
  /** Labels for the time axis; by default the IST day. */
  xLabel?: (t: number) => string;
  times: number[];
  series: Series[];
  hlines?: HLine[];
  fmt: (v: number) => string;
  height?: number;
  /** Draw a line at zero (for % change charts). */
  zero?: boolean;
  /** Value to tag on the right edge. */
  last?: { value: number; label: string } | null;
  className?: string;
  label: string;
}) {
  const n = times.length;
  const vals = [
    ...series.flatMap((s) => s.values.filter((v): v is number => v !== null && Number.isFinite(v))),
    ...hlines.map((h) => h.value),
    ...(zero ? [0] : []),
    ...(last ? [last.value] : []),
  ];
  if (n < 2 || !vals.length)
    return (
      <div className="text-muted-foreground grid place-items-center text-sm" style={{ height }}>
        Not enough data to draw
      </div>
    );
  const hi = Math.max(...vals);
  const lo = Math.min(...vals);
  const pad = (hi - lo) * 0.06 || Math.abs(hi) * 0.001 || 1;
  const top = hi + pad;
  const bot = lo - pad;
  const y = (v: number) => ((top - v) / (top - bot)) * 100;
  const x = (i: number) => (i / (n - 1)) * 100;
  const path = (vs: (number | null)[]) => {
    let d = "";
    let pen = false;
    vs.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(3)} ${y(v).toFixed(3)}`;
      pen = true;
    });
    return d;
  };
  const ticks = [0.1, 0.3, 0.5, 0.7, 0.9].map((k) => bot + (top - bot) * k);
  const days: { i: number; label: string }[] = [];
  let prev = "";
  times.forEach((t, i) => {
    const d = xLabel ? xLabel(t) : formatIstDay(t * 1000).replace(/^\w+ /, "");
    if (d !== prev) days.push({ i, label: d });
    prev = d;
  });
  const step = Math.ceil(days.length / 6);
  const dayTicks = days.filter((_, k) => k % step === 0 && days[k].i < n - 1);

  // Right-edge labels, spread so they don't overlap.
  const tags = [
    ...hlines.map((h) => ({ v: h.value, label: h.label, cls: TONE[h.tone][1] })),
    ...(last ? [{ v: last.value, label: last.label, cls: "bg-primary text-primary-foreground rounded px-1" }] : []),
  ].sort((a, b) => b.v - a.v);
  const placed: number[] = [];
  for (const t of tags) {
    const want = y(t.v);
    const p = placed[placed.length - 1];
    placed.push(p !== undefined && want - p < 5 ? p + 5 : want);
  }

  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)_auto] gap-1.5 pb-5", className)}>
      <div className="relative" style={{ height }}>
        <svg
          className="absolute inset-0 h-full w-full overflow-visible"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label={label}
        >
          {ticks.map((t) => (
            <line
              key={t}
              x1="0"
              x2="100"
              y1={y(t)}
              y2={y(t)}
              stroke="var(--color-border)"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {zero && (
            <line
              x1="0"
              x2="100"
              y1={y(0)}
              y2={y(0)}
              stroke="var(--color-muted-foreground)"
              strokeOpacity="0.6"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {hlines.map((h) => (
            <line
              key={h.label + h.value}
              x1="0"
              x2="100"
              y1={y(h.value)}
              y2={y(h.value)}
              stroke={TONE[h.tone][0]}
              strokeOpacity="0.55"
              strokeDasharray="3 3"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {series.map((s) => (
            <path
              key={s.label}
              d={path(s.values)}
              fill="none"
              stroke={s.color}
              strokeWidth={s.width ?? 1.5}
              strokeDasharray={s.dashed ? "4 3" : undefined}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          ))}
        </svg>
        {ticks.map((t) => (
          <span
            key={t}
            className="num text-muted-foreground bg-card/80 absolute left-1 -translate-y-1/2 rounded-sm px-0.5 text-[11px]"
            style={{ top: `${y(t)}%` }}
          >
            {fmt(t)}
          </span>
        ))}
        <div className="text-muted-foreground absolute right-0 -bottom-5 left-0 h-4 text-[11px]">
          {dayTicks.map((d) => (
            <span key={d.i} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${x(d.i)}%` }}>
              {d.label}
            </span>
          ))}
        </div>
      </div>
      <div className="relative min-w-11" style={{ height }}>
        {tags.map((t, i) => (
          <span
            key={t.label + t.v}
            className={cn("num absolute left-0 -translate-y-1/2 text-[11px] font-medium whitespace-nowrap", t.cls)}
            style={{ top: `${Math.min(placed[i], 99)}%` }}
          >
            {t.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <i
            className="inline-block h-0 w-4 border-t-2"
            style={{ borderColor: i.color, borderStyle: i.dashed ? "dashed" : "solid" }}
          />
          {i.label}
        </span>
      ))}
    </div>
  );
}
