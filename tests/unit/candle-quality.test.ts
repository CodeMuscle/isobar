import { describe, expect, it } from "vitest";
import { checkCandles } from "@/lib/candle-quality";

// Monday 14 Dec 2026, 00:00 UTC.
const MON = Date.UTC(2026, 11, 14) / 1000;
const bar = (i: number, p = 100, tf = 900) => ({
  time: MON + i * tf,
  open: p,
  high: p + 1,
  low: p - 1,
  close: p + 0.5,
});
const run = (n: number) => Array.from({ length: n }, (_, i) => bar(i, 100 + (i % 3)));
const NOW = (MON + 7 * 86_400) * 1000;

describe("candle checks", () => {
  it("passes clean bars", () => {
    const q = checkCandles(run(40), 900, NOW);
    expect(q.issues).toEqual([]);
    expect(q.usable).toBe(true);
  });

  it("finds duplicates, bad order, impossible bars and bars from the future", () => {
    const c = run(40);
    c[10] = { ...c[9] };
    [c[15], c[16]] = [c[16], c[15]];
    c[20] = { ...c[20], high: c[20].low - 1 };
    c.push({ ...bar(41), time: NOW / 1000 + 3600 });
    const q = checkCandles(c, 900, NOW);
    const kinds = q.issues.map((i) => i.kind);
    expect(kinds).toEqual(expect.arrayContaining(["duplicate", "order", "ohlc", "future"]));
    expect(q.usable).toBe(false);
  });

  it("flags a gap in market hours but not the weekend or the daily break", () => {
    const c = run(40);
    const gapped = [...c.slice(0, 20), ...c.slice(26)];
    expect(checkCandles(gapped, 900, NOW).issues.map((i) => i.kind)).toEqual(["gap"]);
    // Friday 21:45 to Sunday 22:00 UTC is the weekend.
    const fri = MON + 4 * 86_400 + 21.75 * 3600;
    const sun = MON + 6 * 86_400 + 22 * 3600;
    const weekend = [
      { ...bar(0), time: fri },
      { ...bar(0), time: sun },
    ];
    expect(checkCandles(weekend, 900, NOW).issues).toEqual([]);
    const hourBreak = [
      { ...bar(0), time: MON + 21 * 3600 },
      { ...bar(0), time: MON + 22 * 3600 },
    ];
    expect(checkCandles(hourBreak, 900, NOW).issues).toEqual([]);
  });

  it("flags an outlier bar", () => {
    const c = run(40);
    c[30] = { ...c[30], high: c[30].high + 80 };
    expect(checkCandles(c, 900, NOW).issues.map((i) => i.kind)).toEqual(["outlier"]);
  });
});
