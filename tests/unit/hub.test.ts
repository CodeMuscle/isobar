import { afterEach, describe, expect, it, vi } from "vitest";
import { parseEnv } from "@/server/env";
import { MarketHub } from "@/server/hub";
import type { StreamEvent } from "@/lib/types";

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json", ...headers } });

afterEach(() => vi.unstubAllGlobals());

describe("MarketHub", () => {
  it("marks Twelve Data instruments unconfigured without a key and never calls upstream for them", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const hub = new MarketHub(parseEnv({ BTC_SOURCE: "twelvedata", FEED_SOURCE: "twelvedata" }));
    const states = hub.snapshot().map((s) => s.state);
    expect(states).toEqual(["unconfigured", "unconfigured", "unconfigured", "unconfigured"]);
    const c = await hub.getCandles("XAUUSD", "5m");
    expect(c.candles).toEqual([]);
    expect(c.error).toMatch(/no Twelve Data API key/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("REST mode: polls prices with the key in a header, fans out to every subscriber", async () => {
    const calls: { url: string; auth: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
        if (url.includes("/quote"))
          return json({
            "XAU/USD": { symbol: "XAU/USD", close: "4100", previous_close: "4000", is_market_open: true },
            "WTI/USD": { symbol: "WTI/USD", close: "70", previous_close: "71", is_market_open: false },
            "BTC/USD": { symbol: "BTC/USD", close: "92000", previous_close: "91000", is_market_open: true },
            NDX: { status: "error", code: 403, message: "not in plan" },
          });
        if (url.includes("/price")) {
          // Only XAU is open, so only XAU may be polled.
          expect(new URL(url).searchParams.get("symbol")).toBe("XAU/USD,BTC/USD");
          return json({ "XAU/USD": { price: "4171.05" }, "BTC/USD": { price: "92418.5" } });
        }
        throw new Error(`unexpected ${url}`);
      }),
    );
    const hub = new MarketHub(
      parseEnv({
        FEED_SOURCE: "twelvedata",
        TWELVEDATA_API_KEY: "secret-key",
        TWELVEDATA_MODE: "rest",
        TWELVEDATA_CREDITS_PER_MINUTE: "100",
        TWELVEDATA_CREDITS_PER_DAY: "0",
        BTC_SOURCE: "twelvedata",
        TD_SYMBOL_BTCUSD: "BTC/USD",
      }),
    );
    const a: StreamEvent[] = [];
    const b: StreamEvent[] = [];
    const offA = hub.subscribe((e) => a.push(e));
    const offB = hub.subscribe((e) => b.push(e));
    await vi.waitFor(() => expect(hub.snapshot().find((s) => s.id === "XAUUSD")!.price).toBe(4171.05), {
      timeout: 2000,
    });

    const snap = Object.fromEntries(hub.snapshot().map((s) => [s.id, s]));
    expect(snap.XAUUSD).toMatchObject({ state: "delayed", reference: 4000 });
    expect(snap.WTOIL).toMatchObject({ state: "closed", price: 70 });
    expect(snap.USTEC).toMatchObject({ state: "unconfigured" });
    expect(snap.USTEC.message).toMatch(/not in plan/);
    expect(calls.every((c) => c.auth === "apikey secret-key")).toBe(true);
    expect(calls.every((c) => !c.url.includes("secret-key"))).toBe(true);
    // A single upstream price poll served both subscribers.
    expect(calls.filter((c) => c.url.includes("/price"))).toHaveLength(1);
    expect(a.some((e) => e.type === "update")).toBe(true);
    expect(b.some((e) => e.type === "update")).toBe(true);
    offA();
    offB();
    (hub as unknown as { stop(): void }).stop();
  });

  it("dedupes concurrent candle fetches and serves the cache", async () => {
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        n++;
        await new Promise((r) => setTimeout(r, 20));
        return json({ values: [{ datetime: "2026-12-14 10:00:00", open: "1", high: "2", low: "0.5", close: "1.5" }] });
      }),
    );
    const hub = new MarketHub(
      parseEnv({ FEED_SOURCE: "twelvedata", TWELVEDATA_API_KEY: "k", TWELVEDATA_CREDITS_PER_MINUTE: "10" }),
    );
    const [x, y] = await Promise.all([hub.getCandles("XAUUSD", "1m"), hub.getCandles("XAUUSD", "1m")]);
    await hub.getCandles("XAUUSD", "1m");
    expect(n).toBe(1);
    expect(x.candles).toHaveLength(1);
    expect(y.stale).toBe(false);
  });

  it("serves an error, not invented data, when over the credit budget", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const hub = new MarketHub(
      parseEnv({ FEED_SOURCE: "twelvedata", TWELVEDATA_API_KEY: "k", TWELVEDATA_CREDITS_PER_MINUTE: "0" }),
    );
    const c = await hub.getCandles("USTEC", "1h");
    expect(c.candles).toEqual([]);
    expect(c.stale).toBe(true);
    expect(c.error).toMatch(/budget/);
  });

  it("a live tick updates intraday candles and leaves daily candles alone", () => {
    const hub = new MarketHub(parseEnv({ BTC_SOURCE: "twelvedata", FEED_SOURCE: "twelvedata" }));
    type Entry = {
      candles: { time: number; open: number; high: number; low: number; close: number }[];
      fetchedAt: number;
      source: string;
    };
    const inner = hub as unknown as { candles: Map<string, Entry>; onPrice(id: string, p: number, ts: number): void };
    const t = Math.floor(Date.UTC(2026, 11, 15, 10, 0) / 1000);
    const bar = { time: t, open: 4100, high: 4105, low: 4095, close: 4100 };
    inner.candles.set("XAUUSD:5m", { candles: [{ ...bar }], fetchedAt: Date.now(), source: "test" });
    inner.candles.set("XAUUSD:1d", {
      candles: [{ ...bar, time: Date.UTC(2026, 11, 15) / 1000 }],
      fetchedAt: Date.now(),
      source: "test",
    });
    const events: StreamEvent[] = [];
    const off = hub.subscribe((e) => events.push(e));
    expect(() => inner.onPrice("XAUUSD", 4110, (t + 60) * 1000)).not.toThrow();
    expect(inner.candles.get("XAUUSD:5m")!.candles.at(-1)).toMatchObject({ high: 4110, close: 4110 });
    expect(inner.candles.get("XAUUSD:1d")!.candles.at(-1)).toMatchObject({ close: 4100 });
    expect(events.some((e) => e.type === "update" && e.instrument.id === "XAUUSD")).toBe(true);
    off();
  });
});
