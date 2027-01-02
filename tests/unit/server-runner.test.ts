import { describe, expect, it, vi } from "vitest";
import type { Candle } from "@/lib/types";

// The strategies are mocked: each test says which setups the scan finds.
const found: { current: object[] } = { current: [] };
vi.mock("@/lib/strategies", () => ({ runStrategies: () => ({ setups: found.current }) }));

const { DEFAULT_GUARD, DEFAULT_GUARD_STATE, DEFAULT_SETTINGS } = await import("@/lib/account");
const { applyConfig, barExit, compactAccount, EMPTY_STATE, serverTick } = await import("@/lib/server-runner");
type Cfg = Parameters<typeof applyConfig>[1];

// Tuesday 13 Jan 2026, 10:00 UTC (15:30 IST), on a 5M boundary.
const NOW = Date.UTC(2026, 0, 13, 10, 0);
const bar = (t: number, o: number, h: number, l: number, c: number): Candle => ({
  time: t / 1000,
  open: o,
  high: h,
  low: l,
  close: c,
});
/** 80 closed 5M bars ending at NOW, flat at 4000, then whatever the test adds. */
const flat = (n = 80) => Array.from({ length: n }, (_, i) => bar(NOW - (n - i) * 3e5, 4000, 4001, 3999, 4000));

const cfg = (over: Partial<Cfg> = {}): Cfg => ({
  on: true,
  tf: "15m",
  off: [],
  seen: [],
  startDay: NOW - 864e5,
  schedules: { enabled: false, items: [] },
  settings: DEFAULT_SETTINGS,
  guard: DEFAULT_GUARD,
  guardState: DEFAULT_GUARD_STATE,
  account: { open: [], closed: [], baseBalance: 50_000, peak: 50_000 },
  pushedAt: NOW - 6e4,
  ...over,
});
const setup = (over: object = {}) => ({
  id: "S&D:1",
  strategy: "Supply and Demand",
  status: "active",
  direction: "long",
  entry: 4000,
  stop: 3990,
  target: 4030,
  time: (NOW - 9e5) / 1000,
  ...over,
});
const tick = (state = applyConfig({ ...EMPTY_STATE, ticks: 1 }, cfg()), bars5 = flat(), now = NOW) =>
  serverTick(state, { now, bars5, barsTf: bars5, prevDay: null });

describe("server runner", () => {
  it("opens a fresh setup at the latest price, 0.50 lot, and records it", () => {
    found.current = [setup()];
    const s = tick();
    expect(s.own.open).toHaveLength(1);
    expect(s.own.open[0]).toMatchObject({ id: "srv-S&D:1", entry: 4000, lots: 0.5, origin: "strategy" });
    expect(s.signals[0]).toMatchObject({ outcome: "opened", position: "srv-S&D:1" });
    expect(s.alerts[0].type).toBe("entry");
    // The next tick doesn't trade it again.
    expect(tick(s).own.open).toHaveLength(1);
  });

  it("clears yesterday's daily loss lock at 00:00 IST and trades again, but keeps an account drawdown lock", () => {
    found.current = [setup()];
    const old = { reason: "Daily loss limit (−$1,621.25 · limit $1,022.65 (2%))", at: NOW - 2 * 864e5 };
    // Settings last pushed before the lock, so only the new-day rule can clear it.
    const pushed = cfg({ pushedAt: NOW - 3 * 864e5 });
    const s = tick(applyConfig({ ...EMPTY_STATE, ticks: 1, lock: old }, pushed));
    expect(s.lock).toBeNull();
    expect(s.own.open).toHaveLength(1);
    expect(s.log.some((l) => /lock has cleared/.test(l.msg))).toBe(true);
    const acc = { reason: "Maximum account drawdown (12%)", at: NOW - 2 * 864e5 };
    const s2 = tick(applyConfig({ ...EMPTY_STATE, ticks: 1, lock: acc }, pushed));
    expect(s2.lock).toEqual(acc);
    expect(s2.own.open).toHaveLength(0);
  });

  it("gives SL and TP1–TP3 in the entry alert, and alerts once as each TP is reached", () => {
    found.current = [setup()];
    const s = tick();
    expect(s.own.open[0].tps).toEqual([4010, 4020, 4030]);
    expect(s.alerts[0].message).toContain("SL 3,990.00 · TP1 4,010.00 · TP2 4,020.00 · TP3 4,030.00");
    found.current = [];
    const up = [...flat(), bar(NOW, 4000, 4012, 3999, 4011), bar(NOW + 3e5, 4011, 4013, 4008, 4010)];
    const s2 = tick(s, up, NOW + 6e5);
    expect(s2.own.open[0].tpHit).toBe(1);
    const tp = s2.alerts.filter((a) => a.type === "tp");
    expect(tp).toHaveLength(1);
    expect(tp[0].message).toContain("TP1 4,010.00 reached");
    // The same bars again: no second alert.
    expect(tick(s2, up, NOW + 6e5).alerts.filter((a) => a.type === "tp")).toHaveLength(1);
  });

  it("does nothing while switched off, and treats setups already on the chart as history on its first tick", () => {
    found.current = [setup()];
    expect(tick(applyConfig(EMPTY_STATE, cfg({ on: false }))).own.open).toHaveLength(0);
    const first = tick(applyConfig(EMPTY_STATE, cfg()), flat());
    expect(first.own.open).toHaveLength(1); // a fresh setup is still traded on the first tick
    found.current = [setup({ id: "old", time: (NOW - 4 * 36e5) / 1000 })];
    const s = tick(applyConfig(EMPTY_STATE, cfg()));
    expect(s.signals.filter((x) => x.outcome === "missed")).toHaveLength(0);
  });

  it("keeps the last 24 tick times so the scheduler's timing can be checked", () => {
    let s = tick();
    for (let i = 1; i <= 30; i++) s = tick(s, flat(), NOW + i * 3e5);
    expect(s.recentTicks).toHaveLength(24);
    expect(s.recentTicks[23]).toBe(NOW + 30 * 3e5);
    expect(s.recentTicks[23] - s.recentTicks[22]).toBe(3e5);
  });

  it("counts a 5M bar as live for 12 minutes after it ends, so a feed a few minutes behind still trades", () => {
    // The last bar started 15 minutes ago and ended 10 minutes ago: still live.
    const late = flat().map((b) => ({ ...b, time: b.time - 600 }));
    expect(tick(undefined, late).lastBlock ?? "").not.toMatch(/No fresh gold price/);
    // Ended 15 minutes ago: stale.
    const old = flat().map((b) => ({ ...b, time: b.time - 900 }));
    expect(tick(undefined, old).lastBlock).toMatch(/No fresh gold price/);
  });

  it("holds back entries on a stale price, and while paused or locked, and says why", () => {
    found.current = [setup()];
    const stale = flat().map((b) => ({ ...b, time: b.time - 3600 }));
    const s = tick(undefined, stale);
    expect(s.own.open).toHaveLength(0);
    expect(s.lastBlock).toMatch(/No fresh gold price/);
    const paused = tick(
      applyConfig({ ...EMPTY_STATE, ticks: 1 }, cfg({ guardState: { ...DEFAULT_GUARD_STATE, paused: true } })),
    );
    expect(paused.own.open).toHaveLength(0);
    expect(paused.signals[0]).toMatchObject({ outcome: "blocked" });
  });

  it("sets the risk lock itself when the day's loss passes the limit", () => {
    found.current = [setup()];
    const loss = {
      id: "x",
      symbol: "XAUUSD" as const,
      side: 1 as const,
      lots: 0.5,
      entry: 4100,
      stop: null,
      target: null,
      openedAt: NOW - 36e5,
      exit: 4080,
      pnl: -1500,
      closedAt: NOW - 18e5,
    };
    const s = tick(
      applyConfig(
        { ...EMPTY_STATE, ticks: 1 },
        cfg({ account: { open: [], closed: [loss], baseBalance: 50_000, peak: 50_000 } }),
      ),
    );
    expect(s.lock?.reason).toMatch(/loss/i);
    expect(s.own.open).toHaveLength(0);
  });

  it("follows the strategy switches, schedules and trade rules", () => {
    found.current = [setup()];
    expect(tick(applyConfig({ ...EMPTY_STATE, ticks: 1 }, cfg({ off: ["Supply and Demand"] }))).own.open).toHaveLength(
      0,
    );
    const sched = cfg({
      schedules: {
        enabled: true,
        items: [
          {
            id: "a",
            name: "Night",
            days: [0, 1, 2, 3, 4],
            from: "01:00",
            to: "02:00",
            strategies: ["Supply and Demand"],
            on: true,
          },
        ],
      },
    });
    expect(tick(applyConfig({ ...EMPTY_STATE, ticks: 1 }, sched)).signals[0].note).toBe("No schedule is running now");
    const rr = cfg({ guard: { ...DEFAULT_GUARD, rules: { requireStop: true, minRR: 5, maxRiskPct: 0 } } });
    const s = tick(applyConfig({ ...EMPTY_STATE, ticks: 1 }, rr));
    expect(s.own.open).toHaveLength(0);
    expect(s.signals[0].outcome).toBe("refused");
  });

  it("doesn't trade setups the browser runner already handled", () => {
    found.current = [setup()];
    expect(tick(applyConfig({ ...EMPTY_STATE, ticks: 1 }, cfg({ seen: ["S&D:1"] }))).own.open).toHaveLength(0);
  });

  it("closes on the first closed 5M bar that reaches the stop or target, stop first when both", () => {
    const p = {
      id: "srv-a",
      symbol: "XAUUSD" as const,
      side: 1 as const,
      lots: 0.5,
      entry: 4000,
      stop: 3990,
      target: 4030,
      openedAt: NOW,
    };
    const later = (k: number, h: number, l: number) => bar(NOW + k * 3e5, 4000, h, l, 4000);
    expect(barExit(p, [later(0, 4031, 3995)], NOW + 6e5)).toMatchObject({ reason: "target", price: 4030 });
    expect(barExit(p, [later(0, 4031, 3989)], NOW + 6e5)).toMatchObject({ reason: "stop", price: 3990 });
    // Still forming: not yet.
    expect(barExit(p, [later(0, 4031, 3995)], NOW + 1e5)).toBeNull();
    // Gapped through the stop: filled at the bar's open.
    expect(barExit(p, [bar(NOW, 3980, 3985, 3975, 3982)], NOW + 6e5)).toMatchObject({ price: 3980 });
  });

  it("takes a stop, target or part close changed by hand in the browser, only when that edit is newer", () => {
    found.current = [];
    const open = {
      id: "srv-e",
      symbol: "XAUUSD" as const,
      side: 1 as const,
      lots: 0.5,
      entry: 4000,
      stop: 3990,
      target: 4030,
      openedAt: NOW - 6e5,
      origin: "strategy" as const,
    };
    const edited = { ...open, stop: 3995, target: 4040, lots: 0.25, editedAt: NOW - 3e4 };
    const at = (browser: typeof edited, own: typeof open & { editedAt?: number }) => {
      const state = applyConfig(
        { ...EMPTY_STATE, ticks: 1 },
        cfg({ account: { open: [browser], closed: [], baseBalance: 50_000, peak: 50_000 } }),
      );
      state.own = { open: [own], closed: [] };
      return tick(state).own.open[0];
    };
    expect(at(edited, open)).toMatchObject({ stop: 3995, target: 4040, lots: 0.25, editedAt: NOW - 3e4 });
    // The server already holds that edit (or a newer one): its own copy stands.
    expect(at(edited, { ...open, editedAt: NOW - 3e4 })).toMatchObject({ stop: 3990, lots: 0.5 });
  });

  it("takes a close made by hand in the browser", () => {
    found.current = [];
    const open = {
      id: "srv-a",
      symbol: "XAUUSD" as const,
      side: 1 as const,
      lots: 0.5,
      entry: 4000,
      stop: 3990,
      target: 4030,
      openedAt: NOW - 6e5,
      origin: "strategy" as const,
    };
    const state = {
      ...applyConfig(
        { ...EMPTY_STATE, ticks: 1 },
        cfg({
          account: {
            open: [],
            closed: [{ ...open, exit: 4010, pnl: 500, closedAt: NOW - 1e5, reason: "manual" as const }],
            baseBalance: 50_000,
            peak: 50_000,
          },
        }),
      ),
    };
    state.own = { open: [open], closed: [] };
    const s = tick(state);
    expect(s.own.open).toHaveLength(0);
    expect(s.own.closed[0]).toMatchObject({ exit: 4010, reason: "manual" });
  });

  it("does not lock on a trade carried over from an earlier day that has not moved since the day began", () => {
    found.current = [];
    const carried = {
      id: "old",
      symbol: "XAUUSD" as const,
      side: 1 as const,
      lots: 0.5,
      entry: 4040,
      stop: 3900,
      target: 4200,
      openedAt: NOW - 3 * 864e5,
    };
    // Down $2,000 since entry, flat all day: no daily loss, so no lock.
    const s = tick(
      applyConfig(
        { ...EMPTY_STATE, ticks: 1 },
        cfg({ account: { open: [carried], closed: [], baseBalance: 50_000, peak: 50_000 } }),
      ),
    );
    expect(s.lock).toBeNull();
  });

  it("drops a stale lock that another device still carries once any device has reset it", () => {
    found.current = [];
    const old = { reason: "Daily loss limit (old)", at: NOW - 864e5 };
    // Device A resets: its settings carry resetAt.
    const reset = applyConfig(
      { ...EMPTY_STATE, ticks: 1, lock: old },
      cfg({ guardState: { ...DEFAULT_GUARD_STATE, resetAt: NOW - 6e4 } }),
    );
    expect(reset.lock).toBeNull();
    // Device B, never reset, pushes its old copy afterwards: the runner ignores it.
    const b = applyConfig(reset, cfg({ pushedAt: NOW - 3e4, guardState: { ...DEFAULT_GUARD_STATE, lock: old } }));
    expect(b.lockClearedAt).toBe(NOW - 6e4);
    expect(tick(b).lastBlock ?? "").not.toMatch(/Risk guard lock/);
    // A lock set after the reset still holds.
    const fresh = { reason: "Daily loss limit (new)", at: NOW - 1e4 };
    const c = applyConfig(reset, cfg({ guardState: { ...DEFAULT_GUARD_STATE, lock: fresh } }));
    expect(tick(c).lastBlock).toMatch(/Daily loss limit \(new\)/);
  });

  it("keeps its own risk lock until a browser pushes after it without one", () => {
    const locked = { ...EMPTY_STATE, lock: { reason: "Daily loss", at: NOW } };
    expect(applyConfig(locked, cfg({ pushedAt: NOW - 1 })).lock).not.toBeNull();
    expect(applyConfig(locked, cfg({ pushedAt: NOW + 1 })).lock).toBeNull();
  });

  it("sends a compact account: recent trades, the rest folded into the balance", () => {
    const t = (i: number, pnl: number, closedAt: number) => ({
      id: `t${i}`,
      symbol: "XAUUSD" as const,
      side: 1 as const,
      lots: 0.5,
      entry: 1,
      stop: null,
      target: null,
      openedAt: closedAt - 1,
      exit: 1,
      pnl,
      closedAt,
    });
    const closed = [...Array.from({ length: 100 }, (_, i) => t(i, 10, NOW - 30 * 864e5 + i)), t(200, -5, NOW - 1000)];
    const a = compactAccount({ open: [], closed }, 50_000, undefined, NOW);
    expect(a.closed.length).toBeLessThanOrEqual(51);
    expect(a.baseBalance + a.closed.reduce((s, c) => s + c.pnl, 0)).toBe(50_000 + 1000 - 5);
  });
});

describe("server runner: desk plans", () => {
  // Daily bars to the end of yesterday: flat near 3980, then a close at 4000 above the 20-day high.
  const D = Date.UTC(2026, 0, 13) / 1000;
  const d1 = [
    ...Array.from({ length: 30 }, (_, i) => bar((D - (32 - i) * 86_400) * 1000, 3980, 3985, 3975, 3980)),
    bar((D - 86_400) * 1000, 3980, 4001, 3979, 4000),
  ];
  const plans = (events: { title: string; time: number }[] = []) => ({
    m15: [],
    h1: [],
    h4: [],
    d1,
    events: events.map((e) => ({
      ...e,
      id: e.title,
      currency: "USD",
      impact: "high" as const,
      forecast: null,
      previous: null,
      actual: null,
    })),
  });
  const run = (
    p: ReturnType<typeof plans>,
    state = applyConfig({ ...EMPTY_STATE, ticks: 1 }, cfg()),
    bars5 = flat(),
    now = NOW,
  ) => serverTick(state, { now, bars5, barsTf: bars5, prevDay: null, plans: p });

  it("opens a daily breakout sized by risk, with a trailing stop and no target, and trails it on 5M bars", () => {
    found.current = [];
    const s = run(plans());
    expect(s.own.open).toHaveLength(1);
    const p = s.own.open[0];
    expect(p).toMatchObject({ strategy: "Daily breakout swing", target: null, entry: 4000 });
    // 0.5% of $50,000 over the stop distance, not the fixed 0.50 lot.
    const r = 4000 - p.stop!;
    expect(p.lots).toBe(Math.floor((250 / (r * 100)) * 100) / 100);
    expect(p.manage).toMatchObject({ trailFromStart: true, trail: r, best: 4000 });
    // A 5M bar to 4020 pulls the stop up behind it.
    const up = [...flat(), bar(NOW, 4000, 4020, 3999, 4019)];
    const next = run(plans(), s, up, NOW + 3e5 + 1);
    expect(next.own.open[0].stop).toBeCloseTo(4020 - r, 2);
  });

  it("stays out around US CPI and says so", () => {
    found.current = [];
    const s = run(plans([{ title: "CPI m/m", time: NOW + 20 * 6e4 }]));
    expect(s.own.open).toHaveLength(0);
    expect(s.signals[0]).toMatchObject({ outcome: "skipped", note: expect.stringMatching(/CPI m\/m/) });
  });
});

describe("strategy behind its backtest", () => {
  const closed = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `b-${i}`,
      symbol: "XAUUSD" as const,
      side: 1 as const,
      lots: 0.5,
      entry: 4000,
      stop: 3990,
      target: 4020,
      openedAt: NOW - 1e9 + i * 1e6,
      exit: 3990,
      pnl: i % 2 ? -1000 : 250, // -2R and +0.5R: -0.75R a trade
      closedAt: NOW - 1e9 + i * 1e6 + 1,
      strategy: "Daily breakout swing",
      origin: "strategy" as const,
    }));
  const review = {
    generatedAt: NOW - 864e5,
    dataFrom: Date.UTC(2009, 0, 1),
    dataTo: Date.UTC(2026, 0, 1),
    bars: 1,
    durationSec: 1,
    strategies: [
      {
        name: "Daily breakout swing",
        group: "Desk plan" as const,
        traded: true,
        from: 0,
        to: 1,
        trades: 229,
        winRate: 44,
        profitFactor: 1.64,
        avgR: 0.22,
        totalR: 50.6,
        maxDrawdownPct: 2.5,
        returnPct: 25,
        profitableYears: 15,
        years: 18,
        recentR: 19,
        recentTrades: 36,
        last12R: 8,
        byYear: [],
        verdict: "keep" as const,
        reasons: [],
      },
    ],
  };
  const withTrades = (n: number) =>
    applyConfig(
      { ...EMPTY_STATE, ticks: 1 },
      cfg({ account: { open: [], closed: closed(n), baseBalance: 50_000, peak: 50_000 } }),
    );

  it("alerts once when a strategy falls clearly behind, and again only after 10 more trades", () => {
    found.current = [];
    const bars5 = flat();
    const s1 = serverTick(withTrades(24), { now: NOW, bars5, barsTf: bars5, prevDay: null, review });
    const drift = s1.alerts.filter((a) => a.type === "drift");
    expect(drift).toHaveLength(1);
    expect(drift[0].message).toMatch(/Daily breakout swing is clearly behind its backtest.*24 live trades/);
    expect(s1.driftCheckedAt).toBe(NOW);
    expect(s1.log.some((l) => l.level === "warn" && l.msg.includes("clearly behind"))).toBe(true);

    // Checked again with 26 trades: the same alert, so nothing new.
    const s2 = serverTick(
      { ...s1, config: withTrades(26).config },
      { now: NOW + 3e5, bars5, barsTf: bars5, prevDay: null, review },
    );
    expect(s2.alerts.filter((a) => a.type === "drift")).toHaveLength(1);
    // 30 trades: a new tens bucket, so it says so again.
    const s3 = serverTick(
      { ...s2, config: withTrades(30).config },
      { now: NOW + 6e5, bars5, barsTf: bars5, prevDay: null, review },
    );
    expect(s3.alerts.filter((a) => a.type === "drift")).toHaveLength(2);
  });

  it("doesn't check on a tick that wasn't given the review", () => {
    found.current = [];
    const s = serverTick(withTrades(24), { now: NOW, bars5: flat(), barsTf: flat(), prevDay: null });
    expect(s.alerts.some((a) => a.type === "drift")).toBe(false);
    expect(s.driftCheckedAt).toBe(0);
  });
});

describe("weekly summary", () => {
  // Sunday 18 Jan 2026, 18:30 IST, and the Monday that began its week.
  const SUN = Date.UTC(2026, 0, 18, 13, 0);
  const MON = Date.UTC(2026, 0, 11, 18, 30);
  const won = {
    id: "srv-w1",
    symbol: "XAUUSD" as const,
    side: 1 as const,
    lots: 0.5,
    entry: 4000,
    stop: 3990,
    target: 4020,
    openedAt: MON + 864e5,
    exit: 4020,
    pnl: 1000,
    closedAt: MON + 864e5 + 3_600_000,
    strategy: "Daily breakout swing",
    origin: "strategy" as const,
  };

  it("sends the week's summary on Sunday evening once, even with the runner switched off", () => {
    found.current = [];
    const start = applyConfig(
      { ...EMPTY_STATE, ticks: 1 },
      cfg({ on: false, account: { open: [], closed: [won], baseBalance: 50_000, peak: 50_000 } }),
    );
    const bars5 = flat();
    const s1 = serverTick(start, { now: SUN, bars5, barsTf: bars5, prevDay: null, review: null });
    const sum = s1.alerts.filter((a) => a.type === "summary");
    expect(sum).toHaveLength(1);
    expect(sum[0].id).toBe(`summary:${MON}`);
    expect(sum[0].message.split("\n")).toEqual([
      "Week: Mon 12 Jan – Sun 18 Jan (IST)",
      "Bot trades: 1 closed, 1 won · +$1,000 · +2.0R",
      "Daily breakout swing: 1 trade, 1 won · +$1,000 · +2.0R",
      "Balance: $51,000 (+$1,000, +2.00% this week, all closed trades)",
      "Against the backtest: No review on 3+ years of history yet, so nothing to compare with",
    ]);
    expect(s1.summaryWeek).toBe(MON);
    const s2 = serverTick(s1, { now: SUN + 3e5, bars5, barsTf: bars5, prevDay: null });
    expect(s2.alerts.filter((a) => a.type === "summary")).toHaveLength(1);
  });
});

describe("cautious restart", () => {
  it("trades at the owner's size factor", () => {
    found.current = [setup()];
    const half = applyConfig({ ...EMPTY_STATE, ticks: 1 }, cfg({ settings: { ...DEFAULT_SETTINGS, sizeFactor: 0.5 } }));
    expect(tick(half).own.open[0].lots).toBe(0.25);
  });

  it("holds new trades at an account drawdown, and trades again once the owner starts a fresh high", () => {
    found.current = [setup()];
    // 12% below the old high of $50,000.
    const account = { open: [], closed: [], baseBalance: 44_000, peak: 50_000 };
    const held = tick(applyConfig({ ...EMPTY_STATE, ticks: 1 }, cfg({ account })));
    expect(held.own.open).toHaveLength(0);
    expect(held.lock?.reason).toMatch(/account drawdown/);
    // A minute later the owner applies the restart: a fresh high at today's equity.
    const at = NOW + 6e4;
    const fresh = cfg({
      account: { ...account, peak: 0 },
      guardState: { ...DEFAULT_GUARD_STATE, peak: 44_000, peakFrom: { at, equity: 44_000 }, resetAt: at },
      pushedAt: at,
    });
    // The held setup was dealt with while locked and isn't traded late; the next one is.
    found.current = [setup({ id: "S&D:2" })];
    const s = tick(applyConfig(held, fresh), flat(), NOW + 12e4);
    expect(s.lock).toBeNull();
    expect(s.own.open).toHaveLength(1);
  });
});
