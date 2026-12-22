import { describe, expect, it, vi } from "vitest";
import type { Candle } from "@/lib/types";

const NOW = Date.UTC(2026, 0, 13, 10, 0);
const bars: Candle[] = Array.from({ length: 80 }, (_, i) => ({
  time: (NOW - (80 - i) * 3e5) / 1000,
  open: 4000,
  high: 4001,
  low: 3999,
  close: 4000,
}));
vi.mock("@/server/hub", () => ({ hub: () => ({ getCandles: async () => ({ candles: bars }) }) }));
vi.mock("@/lib/strategies", () => ({
  runStrategies: () => ({
    setups: [
      {
        id: "S&D:1",
        strategy: "Supply and Demand",
        status: "active",
        direction: "long",
        entry: 4000,
        stop: 3990,
        target: 4030,
        time: (NOW - 9e5) / 1000,
      },
    ],
  }),
}));
const sent: unknown[] = [];
vi.mock("@/server/notify", () => ({ notify: async (e: unknown) => (sent.push(e), "sent") }));

const { MemoryKv, setKvForTests } = await import("@/server/kv");
const { loadState, runTick, saveConfig } = await import("@/server/runner");
const { DEFAULT_GUARD, DEFAULT_GUARD_STATE, DEFAULT_SETTINGS } = await import("@/lib/account");

describe("server runner with its store", () => {
  it("saves settings, trades on a tick, keeps the result, and relays the entry to Telegram", async () => {
    const store = new MemoryKv();
    setKvForTests(store);
    await saveConfig({
      on: true,
      tf: "5m",
      off: [],
      seen: [],
      startDay: NOW - 864e5,
      schedules: { enabled: false, items: [] },
      settings: DEFAULT_SETTINGS,
      guard: DEFAULT_GUARD,
      guardState: DEFAULT_GUARD_STATE,
      account: { open: [], closed: [], baseBalance: 50_000, peak: 50_000 },
      telegram: { on: true },
      pushedAt: NOW,
    });
    const r = await runTick(NOW);
    expect(r).toMatchObject({ ok: true, on: true, open: 1, opened: 1 });
    const { state } = await loadState(store);
    expect(state.own.open[0].id).toBe("srv-S&D:1");
    expect(sent).toHaveLength(1);
    // A second tick: nothing new, nothing re-sent.
    await runTick(NOW + 6e4);
    expect((await loadState(store)).state.own.open).toHaveLength(1);
    expect(sent).toHaveLength(1);
    setKvForTests(undefined);
  });
});
