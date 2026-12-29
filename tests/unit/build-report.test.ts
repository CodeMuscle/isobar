import { afterEach, describe, expect, it, vi } from "vitest";
import { changesSince, closedR, headline, listOf, liveByStrategy } from "@/lib/build-report";
import type { ClosedTrade } from "@/lib/desk";
import { areaOf, releasesFromPulls } from "@/lib/releases";
import { sampleCurve, type ReviewReport, type ReviewStrategy } from "@/lib/review";
import { MemoryKv } from "@/server/kv";
import { readPreviousReport, readReport, saveReport } from "@/server/review";

const trade = (o: Partial<ClosedTrade>): ClosedTrade => ({
  id: "srv-1",
  symbol: "XAUUSD",
  side: 1,
  lots: 0.5,
  entry: 4000,
  stop: 3990,
  target: 4020,
  openedAt: 0,
  exit: 4020,
  pnl: 1000,
  closedAt: 1,
  strategy: "Daily breakout swing",
  origin: "strategy",
  ...o,
});

const strat = (name: string, o: Partial<ReviewStrategy> = {}): ReviewStrategy => ({
  name,
  group: "Desk plan",
  traded: true,
  from: Date.UTC(2009, 0, 1),
  to: Date.UTC(2026, 0, 1),
  trades: 100,
  winRate: 40,
  profitFactor: 1.3,
  avgR: 0.2,
  totalR: 20,
  maxDrawdownPct: 5,
  returnPct: 10,
  profitableYears: 3,
  years: 4,
  recentR: 1,
  recentTrades: 10,
  last12R: 1,
  byYear: [
    { year: 2009, r: 5, trades: 10 },
    { year: 2026, r: 2, trades: 4 },
  ],
  verdict: "keep",
  reasons: [],
  ...o,
});

const report = (strategies: ReviewStrategy[], at = 1): ReviewReport => ({
  generatedAt: at,
  dataFrom: 0,
  dataTo: 1,
  bars: 10,
  durationSec: 60,
  strategies,
});

describe("running total", () => {
  it("adds up every R and samples evenly, always keeping the last point", () => {
    const rs = Array.from({ length: 1000 }, (_, i) => (i % 2 ? 1 : -0.5));
    const times = rs.map((_, i) => i * 1000);
    const c = sampleCurve(times, rs, 100);
    expect(c.length).toBeLessThanOrEqual(101);
    expect(c[c.length - 1]).toEqual([999_000, 250]);
    expect(sampleCurve([5, 6], [1, 2])).toEqual([
      [5, 1],
      [6, 3],
    ]);
    expect(sampleCurve([], [])).toEqual([]);
  });
});

describe("the bot against the backtest", () => {
  it("measures a closed trade in R from the risk it took at entry", () => {
    // 10 dollars of risk on 0.5 lot: $500 is 1R.
    expect(closedR(trade({ pnl: 1000 }))).toBeCloseTo(2);
    // Stop moved to break-even: the R unit kept at entry still counts.
    expect(closedR(trade({ stop: 4000, pnl: -0, manage: { r: 10 } as ClosedTrade["manage"] }))).toBeCloseTo(0);
    expect(closedR(trade({ stop: null }))).toBeNull();
  });

  it("groups the bot's own trades by strategy and counts a half closed by hand with its trade", () => {
    const live = liveByStrategy([
      trade({ id: "srv-1", pnl: 1000 }),
      trade({ id: "srv-2", pnl: -500 }),
      trade({ id: "srv-2~abc", pnl: 250, lots: 0.25, manage: { r: 10, lots0: 0.5 } as ClosedTrade["manage"] }),
      trade({ id: "hand-1", origin: "manual", pnl: 9999 }),
      trade({ id: "imp", reason: "import", pnl: 9999 }),
    ]);
    const d = live.get("Daily breakout swing")!;
    expect(d.trades).toBe(2);
    expect(d.winRate).toBe(50);
    expect(d.totalR).toBeCloseTo(2 - 1 + 0.5);
    expect(d.avgR).toBeCloseTo(0.75);
    expect(d.pnl).toBe(750);
    expect(live.size).toBe(1);
  });
});

describe("since the last review", () => {
  it("gives each strategy's change in R and trades, and a verdict that changed", () => {
    const before = report([strat("A", { totalR: 10, trades: 90, verdict: "watch" }), strat("B")]);
    const now = report([strat("A", { totalR: 12.34 }), strat("B"), strat("C")]);
    const ch = changesSince(now, before);
    expect(ch.get("A")).toEqual({ totalR: 2.3, trades: 10, wasVerdict: "watch" });
    expect(ch.get("B")).toEqual({ totalR: 0, trades: 0, wasVerdict: null });
    expect(ch.has("C")).toBe(false);
    expect(changesSince(now, null).size).toBe(0);
  });

  it("keeps the report it replaces", async () => {
    const kv = new MemoryKv();
    await saveReport(kv, report([strat("A")], 1));
    expect(await readPreviousReport(kv)).toBeNull();
    await saveReport(kv, report([strat("A")], 2));
    expect((await readPreviousReport(kv))?.generatedAt).toBe(1);
    expect((await readReport(kv))?.generatedAt).toBe(2);
  });
});

describe("headline", () => {
  it("counts kept strategies, trades and years", () => {
    const h = headline(report([strat("A"), strat("B", { verdict: "off", trades: 50 })]));
    expect(h.keep.map((s) => s.name)).toEqual(["A"]);
    expect(h.trades).toBe(150);
    expect(h.years).toBe(18);
    expect(listOf(["A", "B", "C"])).toBe("A, B and C");
    expect(listOf(["A"])).toBe("A");
  });
});

describe("releases", () => {
  it("keeps merged pull requests into main, oldest first, with the part of the app each changed", () => {
    const r = releasesFromPulls([
      { number: 3, title: "Trades on the chart", merged_at: "2026-12-20T10:00:00Z", base: { ref: "main" } },
      { number: 2, title: "Telegram alerts", merged_at: "2026-12-10T10:00:00Z", base: { ref: "main" } },
      { number: 4, title: "Closed", merged_at: null, base: { ref: "main" } },
      { number: 5, title: "Other base", merged_at: "2026-12-11T10:00:00Z", base: { ref: "dev" } },
      { nope: true },
    ]);
    expect(r.map((x) => [x.number, x.area])).toEqual([
      [2, "Alerts"],
      [3, "Charts"],
    ]);
    expect(areaOf("Weekly strategy review on all of gold's history")).toBe("Strategies");
    expect(areaOf("Isobar AI agent")).toBe("AI");
    expect(areaOf("Compact sidebar mode")).toBe("Platform");
  });
});

describe("release fetch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("serves the stored copy with the reason when GitHub can't be reached", async () => {
    vi.stubEnv("GITHUB_REPO", "acme/isobar");
    vi.resetModules();
    const { readReleases } = await import("@/server/releases");
    const kv = new MemoryKv();
    const ok = vi.fn(async () =>
      Response.json([{ number: 1, title: "App shell", merged_at: "2026-12-01T10:00:00Z", base: { ref: "main" } }]),
    );
    vi.stubGlobal("fetch", ok);
    const first = await readReleases(kv, Date.now());
    expect(first.items).toHaveLength(1);
    // Fresh for six hours: no second request.
    await readReleases(kv, Date.now() + 3600_000);
    expect(ok).toHaveBeenCalledTimes(1);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("rate limited", { status: 403 })),
    );
    const later = await readReleases(kv, Date.now() + 7 * 3600_000);
    expect(later.items).toHaveLength(1);
    expect(later.error).toBe("GitHub answered 403");
  });
});
