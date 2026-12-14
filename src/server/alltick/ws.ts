import "server-only";
import { randomUUID } from "node:crypto";
import { backoffMs } from "../backoff";
import { logger } from "../log";
import { tickMs, tradeTick, wsMessage } from "./parse";

const log = logger("alltick.ws");

const CMD = {
  heartbeat: 22000,
  subscribeTrades: 22004,
  subscribeReply: 22005,
  tradePush: 22998,
} as const;

/** AllTick allows one request a second per connection; leave a margin. */
const REQUEST_GAP_MS = 1_200;

export interface AllTickWsHandlers {
  onTick: (code: string, price: number, tsMs: number) => void;
  /** A code is now subscribed and will receive pushes. */
  onAccepted: (code: string) => void;
  /** AllTick refused a code (unknown, or not on this token's plan). It is not tried again. */
  onRefused: (code: string, reason: string) => void;
  onStatus: (connected: boolean, reason?: string) => void;
}

/**
 * The single AllTick WebSocket for the whole server (the free plan allows one connection per
 * token). Each new subscribe request replaces the last, so codes are added one at a time:
 * a code AllTick refuses is dropped without losing the ones it accepted.
 */
export class AllTickSocket {
  private ws: WebSocket | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stepTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private stopped = true;
  private seq = 1;
  private readonly accepted = new Set<string>();
  private readonly refused = new Set<string>();
  private readonly codes: string[];
  /** code -> the alternative to try if AllTick refuses it */
  private readonly fallback = new Map<string, string>();

  /** `groups`: per instrument, the codes to try in order. */
  constructor(
    private readonly url: string,
    private readonly token: string,
    groups: string[][],
    private readonly handlers: AllTickWsHandlers,
  ) {
    this.codes = groups.flat();
    for (const g of groups) for (let i = 0; i + 1 < g.length; i++) this.fallback.set(g[i], g[i + 1]);
    this.firsts = groups.map((g) => g[0]);
  }
  private readonly firsts: string[];

  /** For each group, the first code not yet refused (alternatives replace refused codes). */
  private wanted(): string[] {
    return this.firsts
      .map((c) => {
        let code: string | undefined = c;
        while (code && this.refused.has(code)) code = this.fallback.get(code);
        return code;
      })
      .filter((c): c is string => !!c);
  }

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
    if (this.stepTimer) clearTimeout(this.stepTimer);
    this.heartbeat = null;
    this.stepTimer = null;
  }

  private send(ws: WebSocket, cmd_id: number, data: object) {
    const seq_id = this.seq++;
    ws.send(JSON.stringify({ cmd_id, seq_id, trace: randomUUID(), data }));
    return seq_id;
  }

  private connect() {
    const url = new URL(this.url);
    // AllTick only takes the token in the URL; the URL is never logged.
    url.searchParams.set("token", this.token);
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      this.scheduleReconnect(String(e));
      return;
    }
    this.ws = ws;
    let down = false;
    let gotData = false;
    // Subscription state for this connection: known-good codes go first, then one new code per step.
    const live: string[] = [];
    const queue = this.wanted();
    let probing: { seq: number; code: string | null } | null = null;

    let restore = false;
    // If AllTick never answers a subscribe, carry on as if it was accepted; ticks will tell.
    let replyTimer: ReturnType<typeof setTimeout> | undefined;
    const sent = (seq: number, code: string | null) => {
      probing = { seq, code };
      clearTimeout(replyTimer);
      replyTimer = setTimeout(() => onReply(seq, 200, "no reply"), 6_000);
    };

    const step = () => {
      this.stepTimer = null;
      if (ws.readyState !== WebSocket.OPEN) return;
      // After a refusal the subscription was replaced by the failed request: resend the good set.
      if (restore) {
        restore = false;
        if (live.length) {
          sent(this.subscribe(ws, live), null);
          return;
        }
      }
      // First request: everything already known to be accepted, in one go.
      const known = queue.filter((c) => this.accepted.has(c));
      if (known.length) {
        for (const c of known) queue.splice(queue.indexOf(c), 1);
        live.push(...known);
        sent(this.subscribe(ws, live), null);
        for (const c of known) this.handlers.onAccepted(c);
        return;
      }
      const next = queue.shift();
      if (!next) return;
      sent(this.subscribe(ws, [...live, next]), next);
    };

    const onReply = (seq: number | undefined, ret: number | undefined, msg: string | undefined) => {
      if (!probing || seq !== probing.seq) return;
      const code = probing.code;
      probing = null;
      clearTimeout(replyTimer);
      if (ret === 401) {
        // Bad token: nothing will work, so report every code and stop asking.
        for (const c of this.codes) this.handlers.onRefused(c, `token refused (${msg ?? ret})`);
        queue.length = 0;
        return;
      }
      if (ret === 200) {
        if (code) {
          live.push(code);
          this.accepted.add(code);
          this.handlers.onAccepted(code);
        }
      } else if (code) {
        this.refused.add(code);
        this.handlers.onRefused(code, `${ret ?? "?"} ${msg ?? ""}`.trim());
        const alt = this.fallback.get(code);
        if (alt) queue.unshift(alt);
        restore = true;
      }
      if (restore || queue.length) this.stepTimer = setTimeout(step, REQUEST_GAP_MS);
    };

    const onDown = (reason: string) => {
      if (down) return;
      down = true;
      clearTimeout(connectTimeout);
      clearTimeout(replyTimer);
      this.cleanup();
      this.handlers.onStatus(false, reason);
      if (this.stopped || this.ws !== ws) return;
      if (!gotData) this.attempt++;
      this.scheduleReconnect(reason);
    };
    const connectTimeout = setTimeout(() => {
      onDown("connect timeout");
      ws.close();
    }, 15_000);

    ws.addEventListener("open", () => {
      clearTimeout(connectTimeout);
      log.info("connected", { codes: queue });
      this.heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) this.send(ws, CMD.heartbeat, {});
      }, 10_000);
      this.handlers.onStatus(true);
      step();
    });

    ws.addEventListener("message", (ev) => {
      let raw: unknown;
      try {
        raw = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      const m = wsMessage.safeParse(raw);
      if (!m.success) return;
      const { cmd_id, seq_id, ret, msg, data } = m.data;
      if (cmd_id === CMD.tradePush) {
        const t = tradeTick.safeParse(data);
        if (!t.success) return;
        gotData = true;
        this.attempt = 0;
        this.handlers.onTick(t.data.code, t.data.price, tickMs(t.data.tick_time));
      } else if (cmd_id === CMD.subscribeReply) {
        log.info("subscribe reply", { ret, msg });
        onReply(seq_id, ret, msg);
      } else if (ret !== undefined && ret !== 200) {
        log.warn("error frame", { cmd_id, ret, msg });
      }
    });

    ws.addEventListener("close", (ev) =>
      onDown(
        ev.code === 1000 || ev.code === 1005
          ? `closed ${ev.code} (token in use by another connection, or refused)`
          : `closed ${ev.code}`,
      ),
    );
    ws.addEventListener("error", () => onDown("connection error"));
  }

  private subscribe(ws: WebSocket, codes: string[]) {
    return this.send(ws, CMD.subscribeTrades, { symbol_list: codes.map((code) => ({ code })) });
  }

  private scheduleReconnect(reason: string) {
    if (this.stopped) return;
    // At least 5s: reconnecting faster than AllTick's 3s rule between requests gets us cut off.
    const wait = Math.max(5_000, backoffMs(this.attempt));
    log.warn("reconnecting", { reason, inMs: wait });
    this.reconnectTimer = setTimeout(() => this.connect(), wait);
  }
}
