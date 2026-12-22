import { describe, expect, it, vi } from "vitest";
import type { Candle } from "@/lib/types";

// Each timeframe's scan finds all three gold setups, so the test can see which run each one came from.
const runStrategies = vi.fn(({ tf }: { tf: string }) => ({
  setups: ["Liquidity Sweep + MSS", "Previous Day High/Low Reversal", "Supply and Demand"].map((strategy) => ({
    id: `${strategy}:${tf}`,
    strategy,
    status: "active",
  })),
}));
vi.mock("@/lib/strategies", () => ({ runStrategies }));

const { runnerSetups } = await import("@/lib/runner");

const bars = (n: number): Candle[] =>
  Array.from({ length: n }, (_, i) => ({ time: i * 300, open: 1, high: 2, low: 0.5, close: 1.5 }));

describe("runner setups", () => {
  it("reads 5M-entry setups from 5M bars when the runner runs on 15M", () => {
    const out = runnerSetups(bars(100), "15m", { "5m": bars(100) }, null);
    expect(out.map((s) => `${s.strategy} @ ${s.tf}`).sort()).toEqual([
      "Liquidity Sweep + MSS @ 5m",
      "Previous Day High/Low Reversal @ 5m",
      "Supply and Demand @ 15m",
    ]);
  });

  it("leaves them out rather than guess when there are no 5M bars", () => {
    const out = runnerSetups(bars(100), "1h", { "5m": bars(10) }, null);
    expect(out.map((s) => s.strategy)).toEqual(["Supply and Demand"]);
  });

  it("needs no second scan when the runner is already on 5M", () => {
    runStrategies.mockClear();
    const out = runnerSetups(bars(100), "5m", { "5m": bars(100) }, null);
    expect(runStrategies).toHaveBeenCalledTimes(1);
    expect(out).toHaveLength(3);
  });
});
