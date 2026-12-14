import { describe, expect, it } from "vitest";
import { applyTick } from "@/lib/candles";

const bar = (time: number, c: number) => ({ time, open: c, high: c, low: c, close: c });

describe("applyTick", () => {
  it("updates the current bar", () => {
    const out = applyTick([bar(600, 10)], 12, 650_000, 60);
    expect(out).toEqual([{ time: 600, open: 10, high: 12, low: 10, close: 12 }]);
  });
  it("opens a new bar in a later bucket", () => {
    const out = applyTick([bar(600, 10)], 9, 725_000, 60);
    expect(out.at(-1)).toEqual({ time: 720, open: 9, high: 9, low: 9, close: 9 });
    expect(out).toHaveLength(2);
  });
  it("ignores ticks older than the last bar", () => {
    const input = [bar(600, 10)];
    expect(applyTick(input, 5, 500_000, 60)).toBe(input);
  });
  it("does not mutate input and caps length", () => {
    const input = [bar(0, 1), bar(60, 1)];
    const out = applyTick(input, 2, 125_000, 60, 2);
    expect(input).toHaveLength(2);
    expect(out.map((b) => b.time)).toEqual([60, 120]);
  });
});

import { joinUrl } from "@/lib/url";
describe("joinUrl", () => {
  it("keeps a base path", () => {
    expect(String(joinUrl("http://h/td", "/price"))).toBe("http://h/td/price");
    expect(String(joinUrl("https://api.twelvedata.com", "/price"))).toBe("https://api.twelvedata.com/price");
  });
});
