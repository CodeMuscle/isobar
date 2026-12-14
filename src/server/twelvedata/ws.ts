import "server-only";
import { z } from "zod";
import { backoffMs } from "../backoff";
import { logger } from "../log";

const log = logger("twelvedata.ws");

const message = z.discriminatedUnion("event", [
  z.object({
    event: z.literal("price"),
    symbol: z.string(),
    price: z.coerce.number(),
    timestamp: z.coerce.number(),
  }),
  z.object({
    event: z.literal("subscribe-status"),
    status: z.string(),
    success: z.array(z.object({ symbol: z.string() })).nullish(),
    fails: z.array(z.object({ symbol: z.string() })).nullish(),
    messages: z.array(z.string()).nullish(),
  }),
  z.object({ event: z.literal("heartbeat"), status: z.string() }),
]);

export interface TdWsHandlers {
  onPrice: (symbol: string, price: number, tsMs: number) => void;
  onSubscribed: (ok: string[], failed: string[]) => void;
  onStatus: (connected: boolean, reason?: string) => void;
  /** The server refused the connection itself (bad key or plan without WebSocket access). */
  onRejected: (reason: string) => void;
}

/**
 * One WebSocket to Twelve Data for the whole server. Sends heartbeats every 10s as the API
 * requires, reconnects with backoff, and reports which symbols the plan accepted.
 */
export class TwelveDataSocket {
  private ws: WebSocket | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private stopped = true;
  private openedAt = 0;
  private everReceived = false;

  constructor(
    private readonly url: string,
    private readonly apiKey: string,
    private readonly symbols: string[],
    private readonly handlers: TdWsHandlers,
  ) {}

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.cleanup();
    this.ws?.close();
    this.ws = null;
  }

  private cleanup() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  private connect() {
    const url = new URL(this.url);
    // Twelve Data's WebSocket only takes the key as a query parameter; the URL is never logged.
    url.searchParams.set("apikey", this.apiKey);
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      this.scheduleReconnect(String(e));
      return;
    }
    this.ws = ws;
    this.everReceived = false;
    this.openedAt = 0;
    let down = false;
    // Node's WebSocket fires only "error" (no "close") when a connection fails before opening.
    const onDown = (reason: string, code?: number) => {
      if (down) return;
      down = true;
      clearTimeout(connectTimeout);
      this.cleanup();
      this.handlers.onStatus(false, reason);
      if (this.stopped || this.ws !== ws) return;
      // Opened then closed almost at once, with no message, repeatedly: the key or plan is refused.
      if (this.openedAt && !this.everReceived && Date.now() - this.openedAt < 3_000 && this.attempt >= 2) {
        this.handlers.onRejected(`connection closed (${code ?? "?"}) before any data`);
        this.stopped = true;
        return;
      }
      this.scheduleReconnect(reason);
    };
    const connectTimeout = setTimeout(() => {
      onDown("connect timeout");
      ws.close();
    }, 15_000);

    ws.addEventListener("open", () => {
      clearTimeout(connectTimeout);
      this.openedAt = Date.now();
      log.info("connected", { symbols: this.symbols });
      ws.send(
        JSON.stringify({
          action: "subscribe",
          params: { symbols: this.symbols.join(",") },
        }),
      );
      this.heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ action: "heartbeat" }));
      }, 10_000);
      this.handlers.onStatus(true);
    });

    ws.addEventListener("message", (ev) => {
      this.everReceived = true;
      let raw: unknown;
      try {
        raw = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      const parsed = message.safeParse(raw);
      if (!parsed.success) return;
      const m = parsed.data;
      if (m.event === "price") {
        this.attempt = 0;
        this.handlers.onPrice(m.symbol, m.price, m.timestamp * 1000);
      } else if (m.event === "subscribe-status") {
        const ok = (m.success ?? []).map((s) => s.symbol);
        const failed = (m.fails ?? []).map((s) => s.symbol);
        log.info("subscribe-status", { status: m.status, ok, failed });
        if (m.status === "error" && ok.length === 0) {
          this.handlers.onRejected((m.messages ?? []).join("; ") || "subscribe refused");
          return;
        }
        this.handlers.onSubscribed(ok, failed);
      }
    });

    ws.addEventListener("close", (ev) => onDown(`closed ${ev.code}`, ev.code));
    ws.addEventListener("error", () => onDown("connection error"));
  }

  private scheduleReconnect(reason: string) {
    if (this.stopped) return;
    const wait = backoffMs(this.attempt++);
    log.warn("reconnecting", { reason, inMs: wait });
    this.reconnectTimer = setTimeout(() => this.connect(), wait);
  }
}
