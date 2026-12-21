import { describe, expect, it } from "vitest";
import { DEFAULT_GUARD } from "@/lib/account";
import type { ClosedTrade, Position } from "@/lib/desk";
import { discipline, type DisciplineInput } from "@/lib/discipline";

// Tue 15 Dec 2026, 16:00 IST (London session only) as the base time.
const T = Date.parse("2026-12-15T16:00:00+05:30");
const M = 60_000;

const closed = (id: string, over: Partial<ClosedTrade> = {}): ClosedTrade => ({
  id,
  symbol: "XAUUSD",
  side: 1,
  lots: 0.5,
  entry: 2000,
  stop: 1990,
  target: 2030,
  openedAt: T,
  exit: 2030,
  pnl: 1500,
  closedAt: T + 30 * M,
  strategy: "CRT",
  origin: "strategy",
  reason: "target",
  ...over,
});

const base = (over: Partial<DisciplineInput> = {}): DisciplineInput => ({
  open: [],
  closed: [],
  mods: [],
  refusals: [],
  guard: DEFAULT_GUARD,
  startBalance: 50_000,
  maxTrades: 3,
  from: T - 864e5,
  to: T + 864e5,
  ...over,
});

const get = (input: DisciplineInput, id: string) => discipline(input).find((i) => i.id === id)!;

describe("discipline indicators", () => {
  it("finds nothing in clean trading, and says when no rule is set", () => {
    const out = discipline(base({ closed: [closed("a")] }));
    expect(out.every((i) => i.count === 0)).toBe(true);
    expect(out.find((i) => i.id === "rules")!.off).toMatch(/No trade rules/);
  });

  it("checks entries against the trade rules as set now", () => {
    const guard = { ...DEFAULT_GUARD, rules: { requireStop: true, minRR: 2, maxRiskPct: 0 } };
    const input = base({
      guard,
      closed: [closed("a"), closed("b", { target: 2010, openedAt: T + 2 * 3600_000, closedAt: T + 3 * 3600_000 })],
    });
    const r = get(input, "rules");
    expect(r.count).toBe(1);
    expect(r.items[0]).toMatchObject({ tradeId: "b", text: expect.stringContaining("About 1:1") });
  });

  it("counts widened and removed stops, not tightened ones", () => {
    const pos: Position = {
      id: "abcdef12-x",
      symbol: "XAUUSD",
      side: 1,
      lots: 0.5,
      entry: 2000,
      stop: 1985,
      target: 2030,
      openedAt: T,
      origin: "desk",
    };
    const mods = [
      { time: T + M, ticket: "abcdef12", change: "Stop-loss" as const, from: 1990, to: 1985 },
      { time: T + 2 * M, ticket: "abcdef12", change: "Stop-loss" as const, from: 1985, to: 1995 },
      { time: T + 3 * M, ticket: "abcdef12", change: "Stop-loss" as const, from: 1995, to: null },
      { time: T + 4 * M, ticket: "abcdef12", change: "Take-profit" as const, from: 2030, to: 2050 },
    ];
    const r = get(base({ open: [pos], mods }), "stopWidened");
    expect(r.count).toBe(2);
    expect(r.items.map((i) => i.text)).toEqual([
      expect.stringContaining("stop at 1995.00 removed"),
      expect.stringContaining("from 1990.00 to 1985.00"),
    ]);
  });

  it("measures frequency, quick re-entries, stacking and manual closes", () => {
    const trades = [
      closed("a", { pnl: -500, exit: 1990, reason: "stop", closedAt: T + 10 * M }),
      closed("b", { openedAt: T + 15 * M, closedAt: T + 60 * M, reason: "manual", origin: "bot" }),
      closed("c", { openedAt: T + 20 * M, closedAt: T + 50 * M, origin: "desk" }),
      closed("d", { openedAt: T + 120 * M, closedAt: T + 130 * M }),
    ];
    const input = base({ closed: trades });
    expect(get(input, "overCap")).toMatchObject({
      count: 1,
      items: [expect.objectContaining({ text: "4 entries, cap 3" })],
    });
    // b opened 5 min after a's loss, c 10 min after.
    expect(get(input, "quickReentry").count).toBe(2);
    // c opened while b (same side) was open.
    expect(get(input, "stacked").items).toEqual([expect.objectContaining({ tradeId: "c" })]);
    expect(get(input, "manualClose").items).toEqual([
      expect.objectContaining({ tradeId: "b", text: expect.stringContaining("bot") }),
    ]);
  });

  it("finds losing runs in the same strategy and session", () => {
    const losses = [0, 1, 2].map((i) =>
      closed(`l${i}`, {
        pnl: -100,
        exit: 1998,
        reason: "stop",
        openedAt: T + i * 40 * M,
        closedAt: T + i * 40 * M + 20 * M,
      }),
    );
    const r = get(base({ closed: losses }), "lossRun");
    expect(r.count).toBe(1);
    expect(r.items[0].text).toMatch(/^3 losses in a row: CRT · London/);
  });

  it("lists entries in sessions the guard turns off", () => {
    const guard = { ...DEFAULT_GUARD, sessions: { ...DEFAULT_GUARD.sessions, london: false } };
    expect(get(base({ guard, closed: [closed("a")] }), "session").count).toBe(1);
  });
});
