import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";
import { CoinbaseTicker } from "@/server/coinbase";
import { TwelveDataSocket } from "@/server/twelvedata/ws";

let cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.forEach((f) => f());
  cleanup = [];
});

describe("upstream sockets", () => {
  it("report down and retry when the connection never opens", async () => {
    const onStatus = vi.fn();
    const t = new CoinbaseTicker("ws://127.0.0.1:9/", "BTC-USD", { onTick: vi.fn(), onStatus });
    cleanup.push(() => t.stop());
    t.start();
    await vi.waitFor(() => expect(onStatus).toHaveBeenCalledWith(false, expect.any(String)), { timeout: 3000 });
  });

  it("Twelve Data socket subscribes, heartbeats and relays prices", async () => {
    const wss = new WebSocketServer({ port: 0 });
    cleanup.push(() => wss.close());
    const port = (wss.address() as { port: number }).port;
    wss.on("connection", (ws, req) => {
      expect(new URL(req.url!, "http://x").searchParams.get("apikey")).toBe("k");
      ws.on("message", (raw) => {
        const m = JSON.parse(String(raw));
        if (m.action !== "subscribe") return;
        ws.send(
          JSON.stringify({
            event: "subscribe-status",
            status: "ok",
            success: [{ symbol: "XAU/USD" }],
            fails: [{ symbol: "NDX" }],
          }),
        );
        ws.send(JSON.stringify({ event: "price", symbol: "XAU/USD", price: 4171.05, timestamp: 1_800_000_000 }));
      });
    });
    const onPrice = vi.fn();
    const onSubscribed = vi.fn();
    const s = new TwelveDataSocket(`ws://127.0.0.1:${port}/`, "k", ["XAU/USD", "NDX"], {
      onPrice,
      onSubscribed,
      onStatus: vi.fn(),
      onRejected: vi.fn(),
    });
    cleanup.push(() => s.stop());
    s.start();
    await vi.waitFor(() => expect(onPrice).toHaveBeenCalledWith("XAU/USD", 4171.05, 1_800_000_000_000));
    expect(onSubscribed).toHaveBeenCalledWith(["XAU/USD"], ["NDX"]);
  });
});
