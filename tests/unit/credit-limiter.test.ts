import { describe, expect, it } from "vitest";
import { CreditLimiter, pricePollIntervalMs } from "@/server/credit-limiter";

describe("CreditLimiter", () => {
  it("enforces the per-minute share and resets next minute", () => {
    let t = Date.UTC(2026, 11, 14, 10, 0, 5);
    const l = new CreditLimiter(4, 0, () => t);
    expect(l.tryTake(3)).toBe(true);
    expect(l.tryTake(2)).toBe(false);
    expect(l.waitMs(2)).toBe(55_000);
    t += 55_000;
    expect(l.tryTake(2)).toBe(true);
  });
  it("enforces the daily share", () => {
    let t = Date.UTC(2026, 11, 14, 10, 0, 0);
    const l = new CreditLimiter(100, 5, () => t);
    expect(l.tryTake(5)).toBe(true);
    t += 120_000;
    expect(l.tryTake(1)).toBe(false);
    expect(l.waitMs(1)).toBe(Infinity);
    t = Date.UTC(2026, 11, 15, 0, 0, 1);
    expect(l.tryTake(1)).toBe(true);
  });
  it("backs off when the shared account is out of credits", () => {
    let t = Date.UTC(2026, 11, 14, 10, 0, 30);
    const l = new CreditLimiter(100, 0, () => t);
    l.blockUntilNextMinute();
    expect(l.tryTake(1)).toBe(false);
    t = Date.UTC(2026, 11, 14, 10, 1, 2);
    expect(l.tryTake(1)).toBe(true);
  });
});

describe("pricePollIntervalMs", () => {
  it("is limited by the daily budget on the free plan", () => {
    // 3 symbols, 4/min, 400/day → daily cap dominates (~18 min)
    expect(pricePollIntervalMs(3, 4, 400, 15)).toBeCloseTo((86_400_000 * 3) / 240);
  });
  it("respects the floor on generous plans", () => {
    expect(pricePollIntervalMs(3, 300, 0, 15)).toBe(15_000);
  });
  it("is infinite with nothing to poll", () => {
    expect(pricePollIntervalMs(0, 4, 400, 15)).toBe(Infinity);
  });
});
