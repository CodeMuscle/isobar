import { describe, expect, it } from "vitest";
import { pairDeals, serverToUtcMs, type Mt5Deal, type Mt5Push } from "@/lib/mt5";
import { MemoryKv } from "@/server/kv";
import { acceptChunk, acceptPush, bridgeTokenOk, newBridgeToken, readBridge, readChunk, startJob } from "@/server/mt5";

const T0 = Date.UTC(2026, 11, 14, 9);
const deal = (p: Partial<Mt5Deal>): Mt5Deal => ({
  ticket: 1,
  position: 10,
  symbol: "XAUUSD",
  type: "buy",
  entry: "in",
  volume: 0.1,
  price: 4000,
  profit: 0,
  swap: 0,
  commission: -0.5,
  time: T0,
  ...p,
});

describe("MT5 deal pairing", () => {
  it("makes one journal trade per fully closed gold position", () => {
    const trades = pairDeals([
      deal({ ticket: 1, position: 10, type: "buy", entry: "in", volume: 0.2, price: 4000 }),
      deal({
        ticket: 2,
        position: 10,
        type: "sell",
        entry: "out",
        volume: 0.1,
        price: 4010,
        profit: 100,
        time: T0 + 60_000,
      }),
      deal({
        ticket: 3,
        position: 10,
        type: "sell",
        entry: "out",
        volume: 0.1,
        price: 4020,
        profit: 200,
        time: T0 + 120_000,
        reason: "tp",
      }),
      // still open
      deal({ ticket: 4, position: 11, type: "sell", entry: "in", volume: 0.3, price: 4005 }),
      deal({ ticket: 5, position: 11, type: "buy", entry: "out", volume: 0.1, price: 4000, profit: 50 }),
      // not gold
      deal({ ticket: 6, position: 12, symbol: "EURUSD", entry: "in" }),
      deal({ ticket: 7, position: 12, symbol: "EURUSD", entry: "out", type: "sell" }),
    ]);
    expect(trades).toHaveLength(1);
    const t = trades[0];
    expect(t).toMatchObject({ id: "mt5-10", side: 1, lots: 0.2, entry: 4000, origin: "mt5", reason: "target" });
    expect(t.exit).toBeCloseTo(4015);
    expect(t.pnl).toBeCloseTo(300 - 1.5);
    expect(t.closedAt).toBe(T0 + 120_000);
  });

  it("handles brokers that call gold GOLD or XAUUSDm", () => {
    const t = pairDeals([
      deal({ ticket: 1, position: 1, symbol: "GOLD", type: "sell" }),
      deal({ ticket: 2, position: 1, symbol: "GOLD", type: "buy", entry: "out", reason: "sl" }),
      deal({ ticket: 3, position: 2, symbol: "XAUUSDm" }),
      deal({ ticket: 4, position: 2, symbol: "XAUUSDm", type: "sell", entry: "out" }),
    ]);
    expect(t.map((x) => [x.side, x.reason])).toEqual([
      [-1, "stop"],
      [1, "manual"],
    ]);
  });

  it("converts broker server time to UTC, rounding the clock difference", () => {
    // A UTC+2 broker whose clock runs 7 seconds ahead.
    expect(serverToUtcMs(T0 / 1000 + 7200, 7207)).toBe(T0);
  });
});

const push = (over: Partial<Mt5Push> = {}): Mt5Push => ({
  v: 1,
  ea: "1.0",
  offset: 7200,
  every: 60,
  gold: "XAUUSD",
  account: {
    login: 1,
    server: "Demo",
    currency: "USD",
    leverage: 100,
    balance: 1000,
    equity: 1001,
    margin: 0,
    freeMargin: 1001,
    profit: 1,
  },
  positions: [],
  deals: [],
  ...over,
});

describe("MT5 bridge store", () => {
  it("accepts only the current token", async () => {
    const kv = new MemoryKv();
    const token = await newBridgeToken(kv);
    expect(await bridgeTokenOk(kv, token, await kv.get("isobar:mt5:token"))).toBe(true);
    expect(await bridgeTokenOk(kv, token + "x", await kv.get("isobar:mt5:token"))).toBe(false);
    expect(await kv.get("isobar:mt5:token")).not.toContain(token);
  });

  it("keeps the latest state, merges deals and hands out a history job once", async () => {
    const kv = new MemoryKv();
    await newBridgeToken(kv);
    const now = T0 + 5000;
    const d = { ...deal({}), time: T0 / 1000 + 7200 };
    await acceptPush(kv, push({ deals: [d] }), now);
    await acceptPush(kv, push({ deals: [d, { ...d, ticket: 2 }] }), now);
    const r = await readBridge(kv, true, now + 1000);
    expect(r).toMatchObject({ linked: true, connected: true });
    expect(r.deals!.map((x) => x.ticket)).toEqual([1, 2]);
    expect(r.deals![0].time).toBe(T0);
    expect((await readBridge(kv, false, now + 10 * 60_000)).connected).toBe(false);

    const job = await startJob(kv, "H1", 1000, now);
    expect(await acceptPush(kv, push(), now)).toEqual({ id: job.id, tf: "H1", bars: 1000 });
    expect(await acceptPush(kv, push(), now + 1000)).toBeNull();
    await acceptChunk(kv, {
      id: job.id,
      seq: 0,
      total: 1,
      symbol: "XAUUSD",
      offset: 7200,
      bars: [[T0 / 1000 + 7200, 1, 2, 0.5, 1.5, 9]],
    });
    expect(await readChunk(kv, job.id, 0)).toEqual([[T0 / 1000, 1, 2, 0.5, 1.5]]);
    expect(await acceptChunk(kv, { id: "000000000000", seq: 0, total: 1, symbol: "", offset: 0, bars: [] })).toBe(
      "unknown",
    );
  });
});
