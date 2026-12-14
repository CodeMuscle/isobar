import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";
import { cfdMarketOpen } from "@/lib/market-hours";
import { tagNews } from "@/lib/news-tags";
import { GateClosedError, RateGate } from "@/server/alltick/gate";
import { AllTickError, tickMs, toCandles } from "@/server/alltick/parse";
import { AllTickSocket } from "@/server/alltick/ws";
import { dayReference, extractTicks, tickTime } from "@/server/biquote/rest";
import { SignalRHub } from "@/server/biquote/signalr";

let cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.forEach((f) => f());
  cleanup = [];
});

describe("market hours", () => {
  it("follows the CFD week and the daily 5 PM New York break", () => {
    expect(cfdMarketOpen(Date.UTC(2026, 11, 16, 15))).toBe(true); // Wed 10:00 NY
    expect(cfdMarketOpen(Date.UTC(2026, 11, 16, 22, 30))).toBe(false); // Wed 17:30 NY break
    expect(cfdMarketOpen(Date.UTC(2026, 11, 19, 15))).toBe(false); // Saturday
    expect(cfdMarketOpen(Date.UTC(2026, 11, 20, 23, 5))).toBe(true); // Sunday 18:05 NY
  });
});

describe("news tags", () => {
  it("tags headlines by market", () => {
    expect(tagNews("Gold hits record as Fed signals rate cuts")).toEqual(["XAUUSD", "macro"]);
    expect(tagNews("OPEC+ agrees output cut; Brent jumps")).toEqual(["WTOIL"]);
    expect(tagNews("Bitcoin ETF flows turn positive")).toEqual(["BTCUSD"]);
    expect(tagNews("Nvidia lifts the Nasdaq to a fresh high")).toEqual(["USTEC"]);
  });
});

describe("RateGate", () => {
  it("spaces calls and refuses past the daily budget", async () => {
    let now = 0;
    const waits: number[] = [];
    const gate = new RateGate(
      10_000,
      2,
      60_000,
      () => now,
      async (ms) => {
        waits.push(ms);
        now += ms;
      },
    );
    await gate.run(async () => 1);
    await gate.run(async () => 2);
    expect(waits).toEqual([10_000]);
    await expect(gate.run(async () => 3)).rejects.toBeInstanceOf(GateClosedError);
  });

  it("refuses rather than queueing for too long", async () => {
    const gate = new RateGate(
      10_000,
      0,
      5_000,
      () => 0,
      async () => {},
    );
    gate.backoff(60_000);
    await expect(gate.run(async () => 1)).rejects.toThrow(/queue/);
  });
});

describe("AllTick", () => {
  it("parses K-lines oldest first and reports API errors", () => {
    const body = {
      ret: 200,
      msg: "ok",
      data: {
        kline_list: [
          { timestamp: "1700000060", open_price: "2", high_price: "3", low_price: "1", close_price: "2.5" },
          { timestamp: "1700000000", open_price: "1", high_price: "2", low_price: "0.5", close_price: "2" },
        ],
      },
    };
    expect(toCandles(body).map((c) => c.time)).toEqual([1700000000, 1700000060]);
    expect(() => toCandles({ ret: 604, msg: "code unauthorized" })).toThrow(AllTickError);
    expect(tickMs(1_700_000_000)).toBe(1_700_000_000_000);
    expect(tickMs(1_700_000_000_123)).toBe(1_700_000_000_123);
  });

  it("subscribes code by code, skips refused codes and relays ticks", async () => {
    const wss = new WebSocketServer({ port: 0 });
    cleanup.push(() => wss.close());
    const port = (wss.address() as { port: number }).port;
    const seen: string[][] = [];
    wss.on("connection", (ws, req) => {
      expect(new URL(req.url!, "http://x").searchParams.get("token")).toBe("t");
      ws.on("message", (raw) => {
        const m = JSON.parse(String(raw));
        if (m.cmd_id !== 22004) return;
        const codes = m.data.symbol_list.map((s: { code: string }) => s.code);
        seen.push(codes);
        const bad = codes.includes("NAS100");
        ws.send(
          JSON.stringify({
            cmd_id: 22005,
            seq_id: m.seq_id,
            ret: bad ? 604 : 200,
            msg: bad ? "code unauthorized" : "ok",
          }),
        );
        if (!bad && codes.includes("GOLD"))
          ws.send(
            JSON.stringify({ cmd_id: 22998, data: { code: "GOLD", tick_time: "1700000000123", price: "4171.5" } }),
          );
      });
    });
    const onTick = vi.fn();
    const onRefused = vi.fn();
    const onAccepted = vi.fn();
    const s = new AllTickSocket(`ws://127.0.0.1:${port}/`, "t", [["GOLD"], ["NAS100", "US100"]], {
      onTick,
      onAccepted,
      onRefused,
      onStatus: vi.fn(),
    });
    cleanup.push(() => s.stop());
    s.start();
    await vi.waitFor(() => expect(onAccepted).toHaveBeenCalledWith("US100"), { timeout: 8000 });
    expect(onTick).toHaveBeenCalledWith("GOLD", 4171.5, 1_700_000_000_123);
    expect(onRefused).toHaveBeenCalledWith("NAS100", expect.stringContaining("604"));
    // GOLD, then GOLD+NAS100 (refused), then GOLD restored, then GOLD+US100.
    expect(seen).toEqual([["GOLD"], ["GOLD", "NAS100"], ["GOLD"], ["GOLD", "US100"]]);
  }, 12_000);
});

describe("biquote", () => {
  it("derives the day's reference price and quote time", () => {
    const t = { symbol: "XAUUSD", mid: 102, dayDiffPercent: 2, lastQuoteAt: "2026-12-14T10:00:00Z" };
    expect(dayReference(t)).toBeCloseTo(100);
    expect(tickTime(t)).toBe(Date.UTC(2026, 11, 14, 10));
  });

  it("reads ticks in every shape the stream or REST might send", () => {
    const mids = (raw: unknown, hint?: string) => extractTicks(raw, hint).map((t) => [t.symbol, t.mid]);
    expect(mids([{ symbol: "XAUUSD", mid: 4171.2 }])).toEqual([["XAUUSD", 4171.2]]);
    // MetaTrader style: bid/ask only, PascalCase
    expect(mids([{ Symbol: "XAUUSD", Bid: 4171, Ask: 4171.4 }])).toEqual([["XAUUSD", 4171.2]]);
    // [symbol, tick] arguments
    expect(mids(["NAS100", { bid: 25810, ask: 25812 }], "NAS100")).toEqual([["NAS100", 25811]]);
    // keyed by symbol, and wrapped
    expect(mids({ XAUUSD: { mid: 1 }, XTIUSD: { mid: 2 } })).toEqual([
      ["XAUUSD", 1],
      ["XTIUSD", 2],
    ]);
    expect(mids({ data: [{ symbol: "BTCUSD", price: 92000 }] })).toEqual([["BTCUSD", 92000]]);
    expect(mids([{ symbol: "XAUUSD", bid: 0, ask: 0 }])).toEqual([]);
  });

  it("speaks SignalR: negotiate, handshake, invoke and receive", async () => {
    const http = createServer((req, res) => {
      if (req.url?.startsWith("/hubs/tick/negotiate")) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ connectionToken: "abc", negotiateVersion: 1 }));
      } else res.writeHead(404).end();
    });
    const wss = new WebSocketServer({ server: http });
    await new Promise<void>((r) => http.listen(0, r));
    cleanup.push(() => {
      wss.close();
      http.close();
    });
    const port = (http.address() as { port: number }).port;
    const RS = "\u001e";
    let subscribed: unknown;
    wss.on("connection", (ws, req) => {
      expect(new URL(req.url!, "http://x").searchParams.get("id")).toBe("abc");
      ws.on("message", (raw) => {
        for (const f of String(raw).split(RS).filter(Boolean)) {
          const m = JSON.parse(f);
          if (m.protocol === "json") ws.send(`{}${RS}`);
          else if (m.type === 1 && m.target === "Subscribe") {
            subscribed = m.arguments[0];
            ws.send(JSON.stringify({ type: 3, invocationId: m.invocationId }) + RS);
            ws.send(
              JSON.stringify({ type: 1, target: "ReceiveTick", arguments: [{ symbol: "XAUUSD", mid: 4171.2 }] }) + RS,
            );
          }
        }
      });
    });
    const onMessage = vi.fn();
    const hub = new SignalRHub(`http://127.0.0.1:${port}/hubs/tick`, {
      onOpen: (h) => void h.invoke("Subscribe", ["XAUUSD"]),
      onMessage,
      onStatus: vi.fn(),
    });
    cleanup.push(() => hub.stop());
    hub.start();
    await vi.waitFor(() => expect(onMessage).toHaveBeenCalledWith("ReceiveTick", [{ symbol: "XAUUSD", mid: 4171.2 }]));
    expect(subscribed).toEqual(["XAUUSD"]);
  });
});
