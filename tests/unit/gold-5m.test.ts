import { describe, expect, it } from "vitest";
import { backtest } from "@/lib/backtest";
import { playbookStrategies } from "@/lib/rulebook";
import { liquiditySweepMss } from "@/lib/strategies/gold-setups";
import type { Candle } from "@/lib/types";

/** A seeded random walk around 4,000 with weekends shut. */
function walk(days: number, sec: number, seed = 7): Candle[] {
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const start = Date.UTC(2026, 10, 2, 0) / 1000;
  const out: Candle[] = [];
  let p = 4000;
  for (let i = 0; i < (days * 86_400) / sec; i++) {
    const t = start + i * sec;
    const d = new Date(t * 1000);
    if (d.getUTCDay() === 6 || (d.getUTCDay() === 0 && d.getUTCHours() < 22)) continue;
    const c = p + (rnd() - 0.5) * 6;
    out.push({ time: t, open: p, high: Math.max(p, c) + rnd() * 3, low: Math.min(p, c) - rnd() * 3, close: c });
    p = c;
  }
  return out;
}

const params = (name: string) => {
  const st = playbookStrategies(0).find((x) => x.name === name)!;
  return {
    ...st.versions[st.versions.length - 1].params,
    sessions: { asian: true, london: true, newyork: true },
    maxPerDay: 99,
    newsFilter: false,
  };
};
const costs = { balance: 50_000, riskPct: null, lots: 0.5, spread: 0.2, commission: 7, slippage: 0.05 };

describe("5M gold setups", () => {
  it("can't confirm a Liquidity Sweep + MSS entry on 15M bars", () => {
    const c = walk(21, 900);
    let active = 0;
    for (let i = 100; i < c.length; i += 3)
      active += liquiditySweepMss(c.slice(0, i), "15m").filter((x) => x.status === "active").length;
    expect(active).toBe(0);
  });

  it("backtests on 5M bars and finds entries for both 5M setups", async () => {
    const c = walk(21, 300);
    for (const name of ["Liquidity Sweep + MSS", "Previous Day High/Low Reversal"]) {
      const r = await backtest(c, params(name), costs, { tf: "5m" });
      expect(r.trades.length, name).toBeGreaterThan(0);
      for (const t of r.trades) expect((t.entry - t.stop) * t.side, name).toBeGreaterThan(0);
    }
  }, 30_000);
});
