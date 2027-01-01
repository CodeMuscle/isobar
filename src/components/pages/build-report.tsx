"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Chip, ErrorNote, Loading, Page, PageHeader, Panel, Seg } from "@/components/shell/page";
import { useAccount } from "@/hooks/use-account";
import { errorOf, ownerFetch, useOwnerKey } from "@/hooks/use-owner";
import {
  changesSince,
  headline,
  listOf,
  liveByStrategy,
  shortName,
  VERDICT_RANK,
  type Change,
  type LiveStats,
} from "@/lib/build-report";
import { formatNumber } from "@/lib/format";
import { AREAS, type Releases } from "@/lib/releases";
import { historyShortfall, type ReviewReport, type ReviewStrategy, type Verdict } from "@/lib/review";
import { formatIstDate, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

type Loaded = { report: ReviewReport | null; previous: ReviewReport | null };

const VERDICT: Record<Verdict, { label: string; tone: "up" | "amber" | "down" }> = {
  keep: { label: "Keep", tone: "up" },
  watch: { label: "Watch", tone: "amber" },
  off: { label: "Switch off", tone: "down" },
};
const sR = (v: number, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${formatNumber(Math.abs(v), d)}R`;
const yearOf = (ms: number) => new Date(ms).getUTCFullYear();
/** A distinct colour per strategy, spread round the wheel. */
const hue = (i: number) => `hsl(${Math.round((i * 137.508) % 360)} 62% 56%)`;
const useReducedMotion = () => {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    const set = () => setReduced(m.matches);
    set();
    m.addEventListener("change", set);
    return () => m.removeEventListener("change", set);
  }, []);
  return reduced;
};
/** An element's width, watched from whenever the element appears (a callback ref, so a late mount counts). */
const useWidth = <T extends HTMLElement>() => {
  const [el, setEl] = useState<T | null>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, w] as const;
};

/** What we built and which strategies make money: refreshed by each daily review, the bot's trades and GitHub. */
export function BuildReport() {
  const key = useOwnerKey();
  const { desk } = useAccount();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [releases, setReleases] = useState<(Releases & { error?: string }) | null>(null);

  useEffect(() => {
    let live = true;
    void fetch("/api/releases")
      .then((r) => r.json())
      .then((r: Releases & { error?: string }) => live && setReleases(r))
      .catch(() => live && setReleases({ fetchedAt: 0, repo: "", items: [], error: "Can't reach the app server" }));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!key) return;
    let live = true;
    void ownerFetch("/api/review")
      .then(async (res) => {
        if (!live) return;
        if (!res.ok) return setError(await errorOf(res));
        setData((await res.json()) as Loaded);
      })
      .catch(() => live && setError("Can't reach the app server. Check your connection and reload."));
    return () => {
      live = false;
    };
  }, [key]);

  const report = data?.report ?? null;
  const strategies = useMemo(
    () =>
      report
        ? [...report.strategies].sort((a, b) => VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict] || b.avgR - a.avgR)
        : [],
    [report],
  );
  const changes = useMemo(
    () => (report ? changesSince(report, data?.previous ?? null) : new Map<string, Change>()),
    [report, data?.previous],
  );
  const live = useMemo(() => liveByStrategy(desk.closed), [desk.closed]);
  const h = report ? headline(report) : null;
  const rel = releases?.items ?? [];

  return (
    <Page>
      <PageHeader title="Strategy & build report" subtitle="What we built, and which strategies actually make money" />
      {!key ? (
        <Panel>
          <p className="m-0 text-sm">
            Enter the owner passphrase on <Link href="/settings">Sync &amp; connections</Link> to see the report. The
            backtests and your bot&apos;s trades live on the app&apos;s server.
          </p>
        </Panel>
      ) : error ? (
        <ErrorNote>{error}</ErrorNote>
      ) : !data ? (
        <Panel>
          <Loading label="Loading the report" />
        </Panel>
      ) : !report || !h ? (
        <Panel title="No review yet">
          <p className="m-0 text-sm text-pretty">
            The report fills in after the first strategy review. Upload gold&apos;s history on{" "}
            <Link href="/strategy-review">Strategy review</Link>; the review then runs every day at about 08:53 IST.
          </p>
        </Panel>
      ) : (
        <div className="grid gap-6" data-testid="build-report">
          {historyShortfall(report) && (
            <ErrorNote>
              <span data-testid="report-short-history">
                {historyShortfall(report)}. Until then, these verdicts aren&apos;t a reason to change the bot.
              </span>
            </ErrorNote>
          )}
          <Reveal>
            <header className="report-hero grid gap-2 overflow-clip rounded-xl border px-6 py-7 @max-[640px]:px-4 @max-[640px]:py-5">
              <p className="text-muted-foreground m-0 text-xs">
                Updated {formatIstDate(report.generatedAt)}, {formatIstTime(report.generatedAt)} IST · refreshed every
                day
              </p>
              <h2 className="m-0 text-[clamp(1.4rem,4vw,2.2rem)] leading-tight font-semibold text-balance">
                {h.keep.length} of {h.strategies} strategies make money after costs
              </h2>
              <p className="m-0 max-w-[62ch] text-[15px] leading-relaxed text-pretty">
                {h.keep.length ? (
                  <>
                    Keep: <b>{listOf(h.keep.map((s) => s.name))}</b>.{" "}
                  </>
                ) : (
                  "None clears every rule yet. "
                )}
                Tested on {h.years} years of gold, {formatNumber(h.trades, 0)} trades in all.
                {rel.length > 0 && (
                  <>
                    {" "}
                    The app has shipped <b className="num">{rel.length}</b> releases since{" "}
                    {formatIstDate(rel[0].mergedAt)}.
                  </>
                )}
              </p>
            </header>
          </Reveal>

          <Reveal>
            <section
              aria-label="Headline numbers"
              className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3"
            >
              <Tile label="Strategies tested" value={formatNumber(h.strategies, 0)} />
              <Tile label="Trades simulated" value={formatNumber(h.trades, 0)} />
              <Tile label="Years of gold history" value={formatNumber(h.years, 0)} />
              <Tile label="Releases shipped" value={rel.length ? formatNumber(rel.length, 0) : "—"} />
              <Tile
                label="Bot trades closed"
                value={formatNumber(
                  [...live.values()].reduce((a, s) => a + s.trades, 0),
                  0,
                )}
              />
            </section>
          </Reveal>

          <Reveal>
            <Landscape strategies={strategies} />
          </Reveal>
          <Reveal>
            <RunningTotal strategies={strategies} />
          </Reveal>
          <Reveal>
            <Scorecard strategies={strategies} changes={changes} previousAt={data.previous?.generatedAt ?? null} />
          </Reveal>
          <Reveal>
            <LiveVsBacktest strategies={strategies} live={live} />
          </Reveal>
          <Reveal>
            <Timeline releases={releases} />
          </Reveal>
          <details className="text-muted-foreground text-[13px] leading-relaxed">
            <summary className="text-foreground flex min-h-10 cursor-pointer items-center">
              How these numbers are made, and their limits
            </summary>
            <p>
              Each day the review runs every strategy through Isobar&apos;s own backtester with its live rules on all
              stored 5-minute gold bars (from HistData.com, then topped up by the bot every hour): a $50,000 account,
              0.5% risk a trade, $0.20 spread, $7 commission and $0.05 slippage. One R is the money a trade risks.
            </p>
            <p>
              Limits: there is no historical news calendar, so trades aren&apos;t skipped around CPI, NFP and FOMC as
              they are live; spreads before 2015 were often wider than $0.20. Live results are the bot&apos;s closed
              paper trades on this account; a few dozen trades say little. Past results don&apos;t promise future ones.
            </p>
          </details>
        </div>
      )}
    </Page>
  );
}

/** Fades a section in as it scrolls into view (not with reduced motion). */
function Reveal({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) return setShown(true);
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -6% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className={cn(
        "min-w-0 motion-safe:transition-[opacity,transform] motion-safe:duration-700 motion-safe:ease-out",
        shown ? "opacity-100" : "motion-safe:translate-y-4 motion-safe:opacity-0",
      )}
    >
      {children}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-card shadow-card grid gap-1 rounded-xl border px-5 py-4">
      <span className="text-muted-foreground text-xs">{label}</span>
      <b className="num text-2xl font-semibold">{value}</b>
    </div>
  );
}

/* ---------- Every strategy, every year: a 3D landscape, or a flat heatmap ---------- */

function Landscape({ strategies }: { strategies: ReviewStrategy[] }) {
  const [view, setView] = useState<"3d" | "flat">("3d");
  const years = useMemo(() => {
    const ys = strategies.flatMap((s) => s.byYear.map((y) => y.year));
    if (!ys.length) return [];
    const lo = Math.min(...ys);
    return Array.from({ length: Math.max(...ys) - lo + 1 }, (_, i) => lo + i);
  }, [strategies]);
  return (
    <Panel
      title="Every strategy, every year"
      right={
        <Seg
          label="View"
          value={view}
          options={[
            { id: "3d", label: "3D" },
            { id: "flat", label: "Flat" },
          ]}
          onChange={setView}
        />
      }
    >
      <p className="text-muted-foreground m-0 mb-3 max-w-[70ch] text-xs leading-relaxed">
        Each block is one year&apos;s result in R. Green rises above the glass floor (made money); red hangs below it
        (lost).
        {view === "3d"
          ? " Drag the scene, or use the buttons or arrow keys, to turn it; point at or tap a block for its numbers."
          : ""}
      </p>
      {years.length === 0 ? (
        <p className="text-muted-foreground m-0 text-sm">No yearly results yet.</p>
      ) : view === "3d" ? (
        <Land3d strategies={strategies} years={years} />
      ) : (
        <Heatmap strategies={strategies} years={years} />
      )}
    </Panel>
  );
}

type Tip = { x: number; y: number; s: ReviewStrategy; year: number; r: number; n: number };
const VIEW = { spin: -36, tilt: 56 };

/**
 * Every strategy's yearly result as a solid block on a glass floor: green blocks rise (made money), red ones hang
 * below (lost). Drag, or use the buttons or arrow keys, to turn it; point at or tap a block for its numbers.
 */
function Land3d({ strategies, years }: { strategies: ReviewStrategy[]; years: number[] }) {
  const [box, w] = useWidth<HTMLDivElement>();
  const reduced = useReducedMotion();
  const [grownState, setGrown] = useState(false);
  const grown = reduced || grownState;
  const [view, setView] = useState(VIEW);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; y: number; spin: number; tilt: number; mouse: boolean } | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const [focus, setFocus] = useState<string | null>(null);

  const c = 30;
  const b = 18;
  const W = years.length * c;
  const D = strategies.length * c;
  const maxAbs = Math.max(1, ...strategies.flatMap((s) => s.byYear.map((y) => Math.abs(y.r))));
  // Tallest block about 150px before scaling.
  const k = Math.min(3, 150 / maxAbs);
  // Turned any way, the floor is never wider than its diagonal, nor deeper than that at the flattest tilt (20°), so
  // sizing to the diagonal fills a phone's width without cropping the scene when it turns.
  const diag = Math.hypot(W, D) * 1.2;
  const scale = w ? Math.min(0.95, w / diag) : 0.5;
  const height = Math.round(Math.max(280, (diag * 0.8 + 2 * maxAbs * k + 60) * scale));
  const clampTilt = (t: number) => Math.max(20, Math.min(75, t));

  useEffect(() => {
    if (reduced) return;
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setGrown(true)));
    return () => cancelAnimationFrame(id);
  }, [reduced]);

  const turn = (spin: number, tilt = 0) => setView((v) => ({ spin: v.spin + spin, tilt: clampTilt(v.tilt + tilt) }));
  const shown = (name: string) => focus === null || focus === name;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground mr-auto flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1.5">
            <i className="report-bar-up inline-block size-3 rounded-xs" /> Made money
          </span>
          <span className="flex items-center gap-1.5">
            <i className="report-bar-down inline-block size-3 rounded-xs" /> Lost
          </span>
          <span>Height: R for the year (tallest {sR(maxAbs, 0)})</span>
        </span>
        <div className="flex gap-1" role="group" aria-label="Turn the landscape">
          {[
            ["Turn left", "↺", () => turn(-20)],
            ["Turn right", "↻", () => turn(20)],
            ["Tilt up", "⤒", () => turn(0, -10)],
            ["Tilt down", "⤓", () => turn(0, 10)],
          ].map(([label, icon, run]) => (
            <button
              key={label as string}
              type="button"
              aria-label={label as string}
              title={label as string}
              onClick={run as () => void}
              className="hover:bg-accent focus-visible:ring-ring grid size-9 place-items-center rounded-lg border text-sm focus-visible:ring-2 focus-visible:outline-none pointer-coarse:size-10"
            >
              {icon as string}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setView(VIEW);
              setFocus(null);
            }}
            className="hover:bg-accent focus-visible:ring-ring min-h-9 rounded-lg border px-3 focus-visible:ring-2 focus-visible:outline-none pointer-coarse:min-h-10"
          >
            Reset
          </button>
        </div>
      </div>
      <div
        ref={box}
        tabIndex={0}
        className={cn(
          "report-stage focus-visible:ring-ring relative touch-pan-y overflow-hidden rounded-xl select-none focus-visible:ring-2 focus-visible:outline-none",
          dragging ? "cursor-grabbing" : "cursor-grab",
        )}
        style={{ height }}
        role="img"
        aria-label={`3D landscape of yearly results in R for ${strategies.length} strategies, ${years[0]} to ${years[years.length - 1]}. Arrow keys turn it.`}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 30 : 10;
          const moves: Record<string, [number, number]> = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, -step / 2],
            ArrowDown: [0, step / 2],
          };
          if (!moves[e.key]) return;
          e.preventDefault();
          turn(...moves[e.key]);
        }}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, ...view, mouse: e.pointerType === "mouse" };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (!dragging) {
            if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
            // On touch, an up-down swipe scrolls the page; only a sideways one turns the scene.
            if (!d.mouse && Math.abs(dy) > Math.abs(dx)) return void (drag.current = null);
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            setTip(null);
          }
          setView({ spin: d.spin + dx * 0.4, tilt: d.mouse ? clampTilt(d.tilt - dy * 0.25) : d.tilt });
        }}
        onPointerUp={() => {
          drag.current = null;
          setDragging(false);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(false);
        }}
        onPointerLeave={() => !dragging && setTip(null)}
      >
        <div
          className={cn(
            "absolute top-[42%] left-1/2",
            !dragging && "motion-safe:transition-transform motion-safe:duration-500 motion-safe:ease-out",
          )}
          style={{
            width: W,
            height: D,
            transformStyle: "preserve-3d",
            transform: `translate(-50%, -50%) scale(${scale}) perspective(1600px) rotateX(${view.tilt}deg) rotateZ(${view.spin}deg)`,
          }}
        >
          <div className="report-floor absolute inset-0 rounded-md" />
          {strategies.map((s, si) => (
            <Fragment key={s.name}>
              <span
                className={cn(
                  "absolute grid size-5 place-items-center rounded-full text-[11px]",
                  focus === s.name ? "bg-foreground text-background" : "text-muted-foreground",
                )}
                style={{ left: -28, top: si * c + c / 2 - 10 }}
              >
                {si + 1}
              </span>
              {s.byYear.map((cell) => {
                const yi = years.indexOf(cell.year);
                if (yi < 0) return null;
                const v = cell.r;
                const h = Math.max(1.5, Math.abs(v) * k);
                const z0 = v >= 0 ? 0 : -h;
                const up = v >= 0;
                // Fade each face, not the block: opacity on a 3D group flattens it.
                const tone = cn(
                  up ? "report-bar-up" : "report-bar-down",
                  "motion-safe:transition-opacity motion-safe:duration-300",
                );
                const faded = !shown(s.name) || (tip !== null && focus === null && tip.s.name !== s.name);
                return (
                  <div
                    key={cell.year}
                    className={cn(
                      "absolute motion-safe:transition-transform motion-safe:duration-[900ms] motion-safe:ease-out",
                    )}
                    style={{
                      left: yi * c + (c - b) / 2,
                      top: si * c + (c - b) / 2,
                      width: b,
                      height: b,
                      transformStyle: "preserve-3d",
                      transformOrigin: "50% 50% 0",
                      transform: grown ? "scaleZ(1)" : "scaleZ(0.001)",
                      transitionDelay: grown && !reduced ? `${yi * 35 + si * 15}ms` : "0ms",
                    }}
                    onPointerOver={(e) => {
                      if (dragging) return;
                      const er = e.currentTarget.closest(".report-stage")!.getBoundingClientRect();
                      const fr = e.currentTarget.getBoundingClientRect();
                      setTip({
                        x: Math.min(er.width - 196, Math.max(4, fr.left - er.left + fr.width / 2 - 90)),
                        y: Math.max(4, fr.top - er.top - 80),
                        s,
                        year: cell.year,
                        r: v,
                        n: cell.trades,
                      });
                    }}
                  >
                    {/* Top (or, for a loss, the face under the floor), then the four sides. */}
                    <i
                      className={cn("absolute inset-0 rounded-[2px]", tone, faded && "opacity-20")}
                      style={{ transform: `translateZ(${up ? h : z0}px)` }}
                    />
                    {[0, b].map((y) => (
                      <i
                        key={`y${y}`}
                        className={cn("absolute top-0 left-0 brightness-[0.82]", tone, faded && "opacity-20")}
                        style={{
                          width: b,
                          height: h,
                          transformOrigin: "0 0",
                          transform: `translateY(${y}px) translateZ(${z0}px) rotateX(90deg)`,
                        }}
                      />
                    ))}
                    {[0, b].map((x) => (
                      <i
                        key={`x${x}`}
                        className={cn("absolute top-0 left-0 brightness-[0.64]", tone, faded && "opacity-20")}
                        style={{
                          width: h,
                          height: b,
                          transformOrigin: "0 0",
                          transform: `translateX(${x}px) translateZ(${z0}px) rotateY(-90deg)`,
                        }}
                      />
                    ))}
                  </div>
                );
              })}
            </Fragment>
          ))}
          {years.map((y, yi) =>
            yi % 3 && yi !== years.length - 1 ? null : (
              <span key={y} className="text-muted-foreground absolute text-[11px]" style={{ left: yi * c, top: D + 8 }}>
                {y}
              </span>
            ),
          )}
        </div>
        {tip && (
          <div
            className="bg-popover pointer-events-none absolute z-10 w-48 rounded-lg border px-2.5 py-2 text-xs leading-snug shadow-lg"
            style={{ left: tip.x, top: tip.y }}
          >
            <div className="truncate">
              {shortName(tip.s.name)} · {tip.year}
            </div>
            <div>
              <b className={cn("num", tip.r >= 0 ? "text-up" : "text-down")}>{sR(tip.r)}</b>{" "}
              {tip.r >= 0 ? "made" : "lost"}
            </div>
            <div className="text-muted-foreground">{formatNumber(tip.n, 0)} trades</div>
          </div>
        )}
      </div>
      <p className="text-muted-foreground m-0 mt-3 mb-1.5 text-xs">Press a strategy to pick out its row.</p>
      <ol className="m-0 flex list-none flex-wrap gap-1 p-0 text-xs">
        {strategies.map((s, i) => (
          <li key={s.name}>
            <button
              type="button"
              aria-pressed={focus === s.name}
              onClick={() => setFocus((f) => (f === s.name ? null : s.name))}
              className={cn(
                "hover:bg-accent focus-visible:ring-ring flex min-h-9 items-center gap-1.5 rounded-full border px-2.5 focus-visible:ring-2 focus-visible:outline-none pointer-coarse:min-h-10",
                focus === s.name ? "bg-foreground/10 text-foreground" : "text-muted-foreground",
              )}
            >
              <i
                className={cn(
                  "grid size-[18px] place-items-center rounded-full text-[10px] not-italic",
                  focus === s.name ? "bg-foreground text-background" : "bg-foreground/10 text-foreground",
                )}
              >
                {i + 1}
              </i>
              {s.name}
              <span className={cn("num", s.totalR >= 0 ? "text-up" : "text-down")}>{sR(s.totalR, 0)}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Heatmap({ strategies, years }: { strategies: ReviewStrategy[]; years: number[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const left = w < 480 ? 96 : 140;
  const top = 18;
  const cw = Math.max(16, ((w || 600) - left) / years.length);
  const ch = 26;
  const max = Math.max(1, ...strategies.flatMap((s) => s.byYear.map((y) => Math.abs(y.r))));
  return (
    <div ref={ref} className="min-w-0">
      {w > 0 && (
        <svg
          viewBox={`0 0 ${left + cw * years.length} ${top + ch * strategies.length}`}
          className="block h-auto w-full"
          role="img"
          aria-label="Heatmap of yearly results in R by strategy"
        >
          {years.map((y, i) =>
            cw > 26 || i % 2 === 0 ? (
              <text
                key={y}
                x={left + i * cw + cw / 2}
                y={12}
                textAnchor="middle"
                className="fill-muted-foreground text-[11px]"
              >
                &apos;{String(y).slice(2)}
              </text>
            ) : null,
          )}
          {strategies.map((s, si) => (
            <g key={s.name}>
              <text
                x={left - 6}
                y={top + si * ch + ch / 2 + 4}
                textAnchor="end"
                className="fill-muted-foreground text-[11px]"
              >
                {shortName(s.name)}
              </text>
              {s.byYear.map((b) => {
                const yi = years.indexOf(b.year);
                const pct = Math.round(15 + 75 * Math.min(1, Math.abs(b.r) / max));
                return (
                  <g key={b.year} transform={`translate(${left + yi * cw},${top + si * ch})`}>
                    <rect
                      width={cw - 2}
                      height={ch - 2}
                      rx={3}
                      style={{
                        fill: `color-mix(in srgb, var(${b.r >= 0 ? "--up" : "--down"}) ${pct}%, transparent)`,
                      }}
                    >
                      <title>{`${s.name} ${b.year}: ${sR(b.r)}, ${b.trades} trades`}</title>
                    </rect>
                    {cw >= 28 && (
                      <text x={cw / 2 - 1} y={ch / 2 + 3} textAnchor="middle" className="fill-foreground text-[10px]">
                        {Math.round(b.r)}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}

/* ---------- Running total in R ---------- */

function RunningTotal({ strategies }: { strategies: ReviewStrategy[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [hover, setHover] = useState<string | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const reduced = useReducedMotion();
  const [drawnState, setDrawn] = useState(false);
  const drawn = reduced || drawnState;
  useEffect(() => {
    if (reduced) return;
    const id = setTimeout(() => setDrawn(true), 60);
    return () => clearTimeout(id);
  }, [reduced]);

  const series = strategies.filter((s) => s.curve && s.curve.length > 1);
  const pts = series.flatMap((s) => s.curve!);
  if (!series.length)
    return (
      <Panel title="Running total in R, trade by trade">
        <p className="text-muted-foreground m-0 text-sm">The next review adds the running totals.</p>
      </Panel>
    );
  const h = Math.max(260, Math.min(420, (w || 600) * 0.55));
  const ml = 52;
  const mr = 8;
  const mb = 24;
  const t0 = Math.min(...pts.map((p) => p[0]));
  const t1 = Math.max(...pts.map((p) => p[0]));
  const lo = Math.min(0, ...pts.map((p) => p[1]));
  const hi = Math.max(0, ...pts.map((p) => p[1]));
  const span = hi - lo || 1;
  const x = (t: number) => ml + ((t - t0) / (t1 - t0 || 1)) * ((w || 600) - ml - mr);
  const y = (v: number) => 8 + (1 - (v - lo) / span) * (h - mb - 8);
  const step = niceStep(span / 6);
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  const y0 = yearOf(t0);
  const y1 = yearOf(t1);
  const yStep = Math.max(1, Math.ceil((y1 - y0 + 1) / Math.max(3, Math.floor((w || 600) / 90))));
  const visible = (n: string) => (hover ? n === hover : !picked.size || picked.has(n));
  const emph = hover !== null || picked.size > 0;
  const rows =
    at === null
      ? []
      : series
          .filter((s) => visible(s.name) || !emph)
          .map((s) => {
            const c = s.curve!;
            let v: number | null = null;
            for (const p of c) if (p[0] <= at) v = p[1];
            return v === null ? null : ([s.name, v] as const);
          })
          .filter((r): r is readonly [string, number] => r !== null)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8);

  return (
    <Panel title="Running total in R, trade by trade">
      <p className="text-muted-foreground m-0 mb-3 max-w-[70ch] text-xs leading-relaxed">
        Each line adds up a strategy&apos;s results in R from its first trade to its last. A line ending above zero made
        money. Press a name to pick it out.
      </p>
      <div className="mb-3 flex flex-wrap gap-1" aria-label="Strategies">
        {series.map((s) => {
          const i = strategies.indexOf(s);
          const on = picked.has(s.name);
          return (
            <button
              key={s.name}
              type="button"
              aria-pressed={on}
              onClick={() =>
                setPicked((p) => {
                  const n = new Set(p);
                  if (n.has(s.name)) n.delete(s.name);
                  else n.add(s.name);
                  return n;
                })
              }
              onPointerEnter={() => setHover(s.name)}
              onPointerLeave={() => setHover(null)}
              onFocus={(e) => e.currentTarget.matches(":focus-visible") && setHover(s.name)}
              onBlur={() => setHover(null)}
              className={cn(
                "focus-visible:ring-ring inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs focus-visible:ring-2 focus-visible:outline-none pointer-coarse:min-h-10",
                on && "bg-foreground/10 underline underline-offset-3",
              )}
            >
              <i className="inline-block size-2.5 rounded-full" style={{ background: hue(i) }} />
              {shortName(s.name)}
            </button>
          );
        })}
      </div>
      <div ref={ref} className="relative min-w-0">
        {w > 0 && (
          <svg
            viewBox={`0 0 ${w} ${h}`}
            className="block h-auto w-full touch-pan-y"
            role="img"
            aria-label="Running total in R for each strategy over time"
            onPointerMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const mx = ((e.clientX - r.left) / r.width) * w;
              if (mx < ml) return setAt(null);
              setAt(t0 + ((mx - ml) / (w - ml - mr)) * (t1 - t0));
            }}
            onPointerLeave={() => setAt(null)}
          >
            {ticks.map((v) => (
              <g key={v}>
                <line x1={ml} x2={w - mr} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={1} />
                <text x={ml - 6} y={y(v) + 4} textAnchor="end" className="fill-muted-foreground text-[11px]">
                  {v}R
                </text>
              </g>
            ))}
            <line
              x1={ml}
              x2={w - mr}
              y1={y(0)}
              y2={y(0)}
              className="stroke-muted-foreground"
              strokeDasharray="4 3"
              strokeWidth={1}
            />
            {Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i)
              .filter((yr) => (yr - y0) % yStep === 0)
              .map((yr) => {
                const t = Date.UTC(yr, 0, 1);
                if (t < t0) return null;
                return (
                  <text key={yr} x={x(t)} y={h - 6} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                    {yr}
                  </text>
                );
              })}
            {series.map((s) => {
              const i = strategies.indexOf(s);
              const on = visible(s.name);
              const d = s.curve!.map((p, j) => `${j ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
              return (
                <path
                  key={s.name}
                  d={d}
                  pathLength={1}
                  fill="none"
                  stroke={hue(i)}
                  strokeWidth={on && emph ? 3 : 1.6}
                  strokeLinejoin="round"
                  strokeDasharray={1}
                  strokeDashoffset={drawn ? 0 : 1}
                  className="motion-safe:transition-[stroke-dashoffset,opacity] motion-safe:duration-[1800ms] motion-safe:ease-out"
                  style={{ opacity: on ? 1 : 0.15 }}
                />
              );
            })}
            {at !== null && (
              <line x1={x(at)} x2={x(at)} y1={8} y2={h - mb} className="stroke-muted-foreground" strokeWidth={1} />
            )}
          </svg>
        )}
        {at !== null && rows.length > 0 && (
          <div
            className="bg-popover pointer-events-none absolute top-2 z-10 max-w-56 rounded-lg border px-2.5 py-2 text-xs leading-snug shadow-lg"
            style={x(at) > w / 2 ? { right: w - x(at) + 12 } : { left: x(at) + 12 }}
          >
            <div className="text-muted-foreground mb-0.5">
              {new Date(at).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" })}
            </div>
            {rows.map(([n, v]) => (
              <div key={n} className="truncate">
                <b className={cn("num font-medium", v >= 0 ? "text-up" : "text-down")}>{sR(v, 0)}</b> {shortName(n)}
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}

function niceStep(raw: number) {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/* ---------- Scorecard ---------- */

type SortKey = "verdict" | "trades" | "winRate" | "profitFactor" | "avgR" | "totalR" | "maxDrawdownPct" | "change";

function Scorecard({
  strategies,
  changes,
  previousAt,
}: {
  strategies: ReviewStrategy[];
  changes: Map<string, Change>;
  previousAt: number | null;
}) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "verdict", desc: false });
  const val = (s: ReviewStrategy, k: SortKey) =>
    k === "verdict"
      ? VERDICT_RANK[s.verdict] * 1000 - s.avgR
      : k === "change"
        ? (changes.get(s.name)?.totalR ?? 0)
        : s[k];
  const rows = [...strategies].sort((a, b) => (val(a, sort.key) - val(b, sort.key)) * (sort.desc ? -1 : 1));
  const cols: { key: SortKey | null; label: string }[] = [
    { key: null, label: "Strategy" },
    { key: "verdict", label: "Verdict" },
    { key: "trades", label: "Trades" },
    { key: "winRate", label: "Win rate" },
    { key: "profitFactor", label: "Profit factor" },
    { key: "avgR", label: "Avg R" },
    { key: "totalR", label: "Total R" },
    { key: "maxDrawdownPct", label: "Max drawdown" },
    { key: null, label: "Profitable years" },
    ...(previousAt ? [{ key: "change" as const, label: "Since last review" }] : []),
  ];
  return (
    <Panel title="Scorecard">
      <p className="text-muted-foreground m-0 mb-3 max-w-[70ch] text-xs leading-relaxed">
        Profit factor is money won over money lost (above 1 made money). Drawdown is the worst fall from a peak, on a
        $50,000 account risking 0.5% a trade.
        {previousAt
          ? ` "Since last review" compares with ${formatIstDate(previousAt)}.`
          : " After the next review, a column shows what changed."}{" "}
        Press a heading to sort.
      </p>
      <div className="-mx-1 overflow-x-auto px-1">
        <table className="num w-full border-collapse text-xs" data-testid="report-scorecard">
          <thead>
            <tr>
              {cols.map((c, i) => (
                <th
                  key={c.label}
                  aria-sort={c.key && sort.key === c.key ? (sort.desc ? "descending" : "ascending") : undefined}
                  className={cn(
                    "text-muted-foreground border-b px-2.5 py-2 font-medium whitespace-nowrap",
                    i < 2 ? "text-left" : "text-right",
                  )}
                >
                  {c.key ? (
                    <button
                      type="button"
                      className="hover:text-foreground focus-visible:ring-ring min-h-8 rounded focus-visible:ring-2 focus-visible:outline-none"
                      onClick={() =>
                        setSort((s) => ({
                          key: c.key!,
                          desc: s.key === c.key ? !s.desc : c.key !== "verdict" && c.key !== "maxDrawdownPct",
                        }))
                      }
                    >
                      {c.label}
                      {sort.key === c.key ? (sort.desc ? " ↓" : " ↑") : ""}
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const ch = changes.get(s.name);
              return (
                <tr key={s.name}>
                  <td className="border-b px-2.5 py-2 text-left font-sans whitespace-nowrap">{s.name}</td>
                  <td className="border-b px-2.5 py-2 text-left">
                    <Chip tone={VERDICT[s.verdict].tone}>{VERDICT[s.verdict].label}</Chip>
                  </td>
                  <td className="border-b px-2.5 py-2 text-right">{formatNumber(s.trades, 0)}</td>
                  <td className="border-b px-2.5 py-2 text-right">{formatNumber(s.winRate, 1)}%</td>
                  <td className="border-b px-2.5 py-2 text-right">{formatNumber(s.profitFactor, 2)}</td>
                  <td className={cn("border-b px-2.5 py-2 text-right", s.avgR >= 0 ? "text-up" : "text-down")}>
                    {sR(s.avgR, 3)}
                  </td>
                  <td className={cn("border-b px-2.5 py-2 text-right", s.totalR >= 0 ? "text-up" : "text-down")}>
                    {sR(s.totalR)}
                  </td>
                  <td className="border-b px-2.5 py-2 text-right">{formatNumber(s.maxDrawdownPct, 1)}%</td>
                  <td className="border-b px-2.5 py-2 text-right">
                    {s.profitableYears} of {s.years}
                  </td>
                  {previousAt && (
                    <td className="border-b px-2.5 py-2 text-right whitespace-nowrap">
                      {ch ? (
                        <>
                          <span className={ch.totalR > 0 ? "text-up" : ch.totalR < 0 ? "text-down" : undefined}>
                            {ch.totalR === 0 ? "No change" : sR(ch.totalR)}
                          </span>
                          {ch.wasVerdict && (
                            <span className="text-muted-foreground font-sans">
                              {" "}
                              · was {VERDICT[ch.wasVerdict].label}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-muted-foreground font-sans">New</span>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/* ---------- Live trades against the backtest ---------- */

function LiveVsBacktest({ strategies, live }: { strategies: ReviewStrategy[]; live: Map<string, LiveStats> }) {
  const rows = strategies
    .filter((s) => s.traded)
    .map((s) => ({ s, l: live.get(s.name) ?? null }))
    .sort((a, b) => (b.l?.trades ?? 0) - (a.l?.trades ?? 0));
  const any = rows.some((r) => r.l);
  return (
    <Panel title="The bot's trades against the backtest">
      <p className="text-muted-foreground m-0 mb-3 max-w-[70ch] text-xs leading-relaxed">
        The bot&apos;s closed paper trades on this account, measured the same way. Under 20 trades is too few to judge:
        a strategy can win or lose a dozen in a row by chance.
      </p>
      {!any ? (
        <p className="text-muted-foreground m-0 text-sm">
          The bot hasn&apos;t closed a strategy trade on this account yet.
        </p>
      ) : (
        <ul
          className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3 p-0"
          data-testid="report-live"
        >
          {rows
            .filter((r) => r.l)
            .map(({ s, l }) => {
              const gap = l!.avgR !== null ? l!.avgR - s.avgR : null;
              const few = l!.trades < 20;
              return (
                <li key={s.name} className="grid gap-2 rounded-lg border px-3.5 py-3">
                  <div className="flex items-center gap-2">
                    <b className="min-w-0 flex-1 truncate text-[13px] font-medium">{s.name}</b>
                    <Chip tone={VERDICT[s.verdict].tone}>{VERDICT[s.verdict].label}</Chip>
                  </div>
                  <dl className="num m-0 grid grid-cols-3 gap-x-3 gap-y-0.5 text-xs">
                    <dt className="text-muted-foreground font-sans" />
                    <dt className="text-muted-foreground text-right font-sans">Live</dt>
                    <dt className="text-muted-foreground text-right font-sans">Backtest</dt>
                    <dd className="text-muted-foreground m-0 font-sans">Trades</dd>
                    <dd className="m-0 text-right">{formatNumber(l!.trades, 0)}</dd>
                    <dd className="m-0 text-right">{formatNumber(s.trades, 0)}</dd>
                    <dd className="text-muted-foreground m-0 font-sans">Win rate</dd>
                    <dd className="m-0 text-right">{formatNumber(l!.winRate, 0)}%</dd>
                    <dd className="m-0 text-right">{formatNumber(s.winRate, 0)}%</dd>
                    <dd className="text-muted-foreground m-0 font-sans">Avg R</dd>
                    <dd className={cn("m-0 text-right", (l!.avgR ?? 0) >= 0 ? "text-up" : "text-down")}>
                      {l!.avgR === null ? "—" : sR(l!.avgR, 2)}
                    </dd>
                    <dd className={cn("m-0 text-right", s.avgR >= 0 ? "text-up" : "text-down")}>{sR(s.avgR, 2)}</dd>
                  </dl>
                  <p className="text-muted-foreground m-0 text-xs">
                    {few
                      ? `${l!.trades} trade${l!.trades === 1 ? "" : "s"} so far: too few to compare.`
                      : gap === null
                        ? "No stop on these trades, so no R."
                        : Math.abs(gap) < 0.05
                          ? "Live is in line with the backtest."
                          : gap > 0
                            ? `Live is ${sR(gap, 2)} a trade better than the backtest.`
                            : `Live is ${sR(-gap, 2)} a trade worse than the backtest.`}{" "}
                    Booked {l!.pnl >= 0 ? "+" : "−"}${formatNumber(Math.abs(l!.pnl), 2)}.
                  </p>
                </li>
              );
            })}
        </ul>
      )}
    </Panel>
  );
}

/* ---------- Build timeline ---------- */

function Timeline({ releases }: { releases: (Releases & { error?: string }) | null }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [all, setAll] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; n: number } | null>(null);
  const items = releases?.items ?? [];
  const areas = AREAS.filter((a) => items.some((r) => r.area === a));
  const ml = w < 480 ? 74 : 90;
  const row = 30;
  const h = areas.length * row + 30;
  const t0 = items[0]?.mergedAt ?? 0;
  const t1 = items[items.length - 1]?.mergedAt ?? 1;
  const x = (t: number) => ml + ((t - t0) / (t1 - t0 || 1)) * ((w || 600) - ml - 12);
  const days = Math.round((t1 - t0) / 864e5);
  const tickEvery = Math.max(1, Math.ceil(days / Math.max(3, Math.floor((w || 600) / 110))));
  const list = [...items].reverse();
  return (
    <Panel
      title="How the app was built"
      right={releases?.error && items.length > 0 ? <Chip tone="amber">Last copy</Chip> : undefined}
    >
      <p className="text-muted-foreground m-0 mb-3 max-w-[70ch] text-xs leading-relaxed">
        Every release merged into Isobar, by date and by the part of the app it changed. Read from GitHub every few
        hours.
      </p>
      {!releases ? (
        <Loading label="Loading releases" rows={2} />
      ) : items.length === 0 ? (
        <p className="text-muted-foreground m-0 text-sm">{releases.error ?? "No releases yet."}</p>
      ) : (
        <>
          <div ref={ref} className="relative min-w-0" data-testid="report-timeline">
            {w > 0 && (
              <svg
                viewBox={`0 0 ${w} ${h}`}
                className="block h-auto w-full"
                role="img"
                aria-label={`${items.length} releases from ${formatIstDate(t0)} to ${formatIstDate(t1)}`}
                onPointerLeave={() => setTip(null)}
              >
                {areas.map((a, i) => (
                  <g key={a}>
                    <line x1={ml} x2={w - 12} y1={i * row + row / 2} y2={i * row + row / 2} className="stroke-border" />
                    <text
                      x={ml - 8}
                      y={i * row + row / 2 + 4}
                      textAnchor="end"
                      className="fill-muted-foreground text-[11px]"
                    >
                      {a}
                    </text>
                  </g>
                ))}
                {Array.from({ length: Math.floor(days / tickEvery) + 1 }, (_, i) => t0 + i * tickEvery * 864e5).map(
                  (t) => (
                    <text key={t} x={x(t)} y={h - 6} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                      {new Date(t).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        timeZone: "Asia/Kolkata",
                      })}
                    </text>
                  ),
                )}
                {items.map((r, i) => {
                  const cy = areas.indexOf(r.area) * row + row / 2;
                  return (
                    <circle
                      key={r.number}
                      cx={x(r.mergedAt)}
                      cy={cy}
                      r={tip?.n === r.number ? 8 : 6}
                      style={{ fill: hue(AREAS.indexOf(r.area) * 3) }}
                      className="stroke-card motion-safe:transition-[r] motion-safe:duration-150"
                      strokeWidth={2}
                      onPointerEnter={() => setTip({ x: x(r.mergedAt), y: cy, n: r.number })}
                    >
                      <title>{`#${r.number} · ${formatIstDate(r.mergedAt)} · ${r.title}`}</title>
                      <desc>{i}</desc>
                    </circle>
                  );
                })}
              </svg>
            )}
            {tip &&
              (() => {
                const r = items.find((i) => i.number === tip.n)!;
                return (
                  <div
                    className="bg-popover pointer-events-none absolute z-10 w-60 rounded-lg border px-2.5 py-2 text-xs leading-snug shadow-lg"
                    style={{ left: Math.min(Math.max(4, tip.x - 120), w - 244), top: tip.y + 14 }}
                  >
                    <div className="text-muted-foreground">
                      #{r.number} · {formatIstDate(r.mergedAt)} · {r.area}
                    </div>
                    <div>{r.title}</div>
                  </div>
                );
              })()}
          </div>
          <ol className="m-0 mt-4 grid list-none [columns:2_320px] gap-1.5 p-0 text-xs leading-snug">
            {(all ? list : list.slice(0, 12)).map((r) => (
              <li key={r.number} className="break-inside-avoid pb-1.5">
                <time className="text-muted-foreground num">{formatIstDate(r.mergedAt)}</time> · {r.title}
              </li>
            ))}
          </ol>
          {list.length > 12 && (
            <button
              type="button"
              onClick={() => setAll((a) => !a)}
              className="hover:bg-accent mt-2 min-h-10 rounded-lg border px-3 text-[13px]"
            >
              {all ? "Show the latest 12" : `Show all ${list.length}`}
            </button>
          )}
        </>
      )}
    </Panel>
  );
}
