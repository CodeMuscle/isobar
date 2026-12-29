import { describe, expect, it } from "vitest";
import { dailyLockExpired, DEFAULT_GUARD_STATE, DEFAULT_SETTINGS, lockKind, summarize } from "@/lib/account";
import type { ClosedTrade } from "@/lib/desk";
import { istDayStart } from "@/lib/time";

// Tuesday 29 Dec 2026, 10:00 IST.
const NOW = Date.UTC(2026, 11, 29, 4, 30);
const TODAY = istDayStart(NOW);
const loss = (closedAt: number, id = String(closedAt)): ClosedTrade => ({
  id,
  symbol: "XAUUSD",
  side: 1,
  lots: 0.5,
  entry: 3600,
  stop: 3590,
  target: 3630,
  openedAt: closedAt - 6e5,
  exit: 3590,
  pnl: -500,
  closedAt,
  reason: "stop",
});

describe("daily risk locks reset each IST day", () => {
  it("expires a daily loss, daily drawdown or streak lock from an earlier day, not today's", () => {
    const y = TODAY - 3600e3;
    expect(dailyLockExpired({ reason: "Daily loss limit (−$1,621.25)", at: y }, NOW)).toBe(true);
    expect(dailyLockExpired({ reason: "x", at: y, id: "dailydd" }, NOW)).toBe(true);
    expect(dailyLockExpired({ reason: "Consecutive losses (3 of 3)", at: y }, NOW)).toBe(true);
    expect(dailyLockExpired({ reason: "Daily loss limit (x)", at: TODAY + 60e3 }, NOW)).toBe(false);
  });

  it("keeps the account drawdown lock until a manual reset", () => {
    const lock = { reason: "Maximum account drawdown (10%)", at: TODAY - 5 * 864e5 };
    expect(lockKind(lock)).toBe("accdd");
    expect(dailyLockExpired(lock, NOW)).toBe(false);
    expect(dailyLockExpired(null, NOW)).toBe(false);
  });

  it("counts consecutive losses within today only, and since a manual reset", () => {
    const desk = { open: [], closed: [loss(TODAY - 7200e3), loss(TODAY - 3600e3), loss(TODAY + 60e3)] };
    expect(summarize(desk, DEFAULT_SETTINGS, {}, NOW).consecutiveLosses).toBe(1);
    const desk2 = { open: [], closed: [loss(TODAY + 60e3), loss(TODAY + 120e3), loss(TODAY + 180e3)] };
    expect(summarize(desk2, DEFAULT_SETTINGS, {}, NOW).consecutiveLosses).toBe(3);
    const gs = { ...DEFAULT_GUARD_STATE, resetAt: TODAY + 150e3 };
    expect(summarize(desk2, DEFAULT_SETTINGS, {}, NOW, gs).consecutiveLosses).toBe(1);
  });
});
