import "server-only";
import { backoffMs } from "../backoff";
import { logger } from "../log";

const log = logger("biquote.hub");

/** SignalR JSON hub protocol: every frame ends with the ASCII record separator. */
const RS = "\u001e";
const MSG = { invocation: 1, completion: 3, ping: 6, close: 7 } as const;

export interface HubHandlers {
  onMessage: (target: string, args: unknown[]) => void;
  /** Called on every (re)connect once the handshake is done; subscribe here. */
  onOpen: (hub: SignalRHub) => void;
  onStatus: (connected: boolean, reason?: string) => void;
}

/**
 * Minimal SignalR client (JSON protocol, WebSocket transport) on Node's built-in WebSocket:
 * negotiate, handshake, keep-alive pings, invocations and reconnect with backoff.
 */
export class SignalRHub {
  private ws: WebSocket | null = null;
  private stopped = true;
  private attempt = 0;
  private invocationId = 1;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly pending = new Map<string, (error: string | null) => void>();

  constructor(
    private readonly hubUrl: string,
    private readonly handlers: HubHandlers,
  ) {}

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    void this.connect();
  }

  stop() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.cleanup();
    this.ws?.close();
    this.ws = null;
  }

  /** Calls a hub method; resolves with the server's error text, or null on success. */
  invoke(target: string, ...args: unknown[]): Promise<string | null> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.resolve("not connected");
    const id = String(this.invocationId++);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(null); // some hubs never complete void methods; treat silence as success
      }, 10_000);
      this.pending.set(id, (err) => {
        clearTimeout(timer);
        resolve(err);
      });
      ws.send(JSON.stringify({ type: MSG.invocation, invocationId: id, target, arguments: args }) + RS);
    });
  }

  private cleanup() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.watchdog) clearTimeout(this.watchdog);
    this.pingTimer = null;
    this.watchdog = null;
    for (const done of this.pending.values()) done("disconnected");
    this.pending.clear();
  }

  /** Negotiate for a connection token; fall back to a direct WebSocket if the server skips it. */
  private async socketUrl(): Promise<URL> {
    const base = new URL(this.hubUrl);
    try {
      const n = new URL(base);
      n.pathname = `${n.pathname.replace(/\/$/, "")}/negotiate`;
      n.searchParams.set("negotiateVersion", "1");
      const res = await fetch(n, { method: "POST", cache: "no-store", signal: AbortSignal.timeout(10_000) });
      if (res.ok) {
        const body = (await res.json()) as { connectionToken?: string; connectionId?: string };
        const token = body.connectionToken ?? body.connectionId;
        if (token) base.searchParams.set("id", token);
      }
    } catch (e) {
      log.debug("negotiate failed; trying a direct WebSocket", { error: String(e) });
    }
    base.protocol = base.protocol === "http:" ? "ws:" : base.protocol === "https:" ? "wss:" : base.protocol;
    return base;
  }

  private async connect() {
    if (this.stopped) return;
    let url: URL;
    try {
      url = await this.socketUrl();
    } catch (e) {
      this.scheduleReconnect(String(e));
      return;
    }
    if (this.stopped) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      this.scheduleReconnect(String(e));
      return;
    }
    this.ws = ws;
    let down = false;
    let handshaken = false;
    let buffer = "";

    const onDown = (reason: string) => {
      if (down) return;
      down = true;
      clearTimeout(connectTimeout);
      this.cleanup();
      this.handlers.onStatus(false, reason);
      if (this.stopped || this.ws !== ws) return;
      this.scheduleReconnect(reason);
    };
    // Server pings every 15s by default; 30s of silence means the connection is gone.
    const feedWatchdog = () => {
      if (this.watchdog) clearTimeout(this.watchdog);
      this.watchdog = setTimeout(() => {
        onDown("no data for 30s");
        ws.close();
      }, 30_000);
    };
    const connectTimeout = setTimeout(() => {
      onDown("connect timeout");
      ws.close();
    }, 15_000);

    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ protocol: "json", version: 1 }) + RS);
    });

    ws.addEventListener("message", (ev) => {
      feedWatchdog();
      buffer += String(ev.data);
      const frames = buffer.split(RS);
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        if (!frame) continue;
        let m: { type?: number; target?: string; arguments?: unknown[]; invocationId?: string; error?: string };
        try {
          m = JSON.parse(frame);
        } catch {
          continue;
        }
        if (!handshaken) {
          handshaken = true;
          clearTimeout(connectTimeout);
          if (m.error) {
            log.warn("handshake refused", { error: m.error });
            onDown(`handshake refused: ${m.error}`);
            ws.close();
            return;
          }
          this.attempt = 0;
          this.pingTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: MSG.ping }) + RS);
          }, 15_000);
          log.info("connected");
          this.handlers.onStatus(true);
          this.handlers.onOpen(this);
          continue;
        }
        if (m.type === MSG.invocation && m.target) this.handlers.onMessage(m.target, m.arguments ?? []);
        else if (m.type === MSG.completion && m.invocationId) {
          this.pending.get(m.invocationId)?.(m.error ?? null);
          this.pending.delete(m.invocationId);
        } else if (m.type === MSG.close) {
          onDown(`server closed${m.error ? `: ${m.error}` : ""}`);
          ws.close();
          return;
        }
      }
    });

    ws.addEventListener("close", (ev) => onDown(`closed ${ev.code}`));
    ws.addEventListener("error", () => onDown("connection error"));
  }

  private scheduleReconnect(reason: string) {
    if (this.stopped) return;
    const wait = backoffMs(this.attempt++);
    log.warn("reconnecting", { reason, inMs: wait });
    this.reconnectTimer = setTimeout(() => void this.connect(), wait);
  }
}
