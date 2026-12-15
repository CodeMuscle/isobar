import { z } from "zod";
import type { ClosedTrade } from "./desk";

const num = z.number().finite();
const str = (max: number) => z.string().max(max);

// ---------- what the Expert Advisor sends (times are the broker's server time, in seconds) ----------

export const mt5AccountSchema = z.object({
  login: num,
  server: str(120),
  company: str(120).optional(),
  currency: str(12),
  leverage: num,
  balance: num,
  equity: num,
  margin: num,
  freeMargin: num,
  marginLevel: num.optional(),
  profit: num,
  tradeMode: z.enum(["demo", "contest", "real"]).optional(),
});

export const mt5PositionInSchema = z.object({
  ticket: num,
  identifier: num.optional(),
  symbol: str(40),
  type: z.enum(["buy", "sell"]),
  volume: num,
  priceOpen: num,
  sl: num,
  tp: num,
  priceCurrent: num,
  profit: num,
  swap: num,
  time: num,
  magic: num.optional(),
  comment: str(64).optional(),
});

export const mt5DealInSchema = z.object({
  ticket: num,
  order: num.optional(),
  position: num,
  symbol: str(40),
  type: z.enum(["buy", "sell"]),
  entry: z.enum(["in", "out", "inout", "out_by"]),
  volume: num,
  price: num,
  profit: num,
  swap: num,
  commission: num,
  fee: num.optional(),
  time: num,
  reason: str(16).optional(),
  magic: num.optional(),
  comment: str(64).optional(),
});

export const mt5PushSchema = z.object({
  v: z.literal(1),
  ea: str(16),
  /** TimeTradeServer() − TimeGMT(), seconds. */
  offset: num,
  /** How often the EA sends a heartbeat, seconds. */
  every: num.optional(),
  gold: str(40),
  account: mt5AccountSchema,
  positions: z.array(mt5PositionInSchema).max(500),
  deals: z.array(mt5DealInSchema).max(1000),
  terminal: z.object({ connected: z.boolean(), build: num, tradeAllowed: z.boolean().optional() }).optional(),
});
export type Mt5Push = z.infer<typeof mt5PushSchema>;

// ---------- what Isobar stores and serves (times are epoch ms, UTC) ----------

export type Mt5Account = z.infer<typeof mt5AccountSchema>;
export type Mt5Position = Omit<z.infer<typeof mt5PositionInSchema>, "time"> & { time: number };
export type Mt5Deal = Omit<z.infer<typeof mt5DealInSchema>, "time"> & { time: number };

export interface Mt5State {
  at: number;
  ea: string;
  every: number;
  gold: string;
  account: Mt5Account;
  positions: Mt5Position[];
  terminal?: Mt5Push["terminal"];
  /** Broker server time minus UTC, seconds (rounded to 15 minutes). */
  offset: number;
}

export interface Mt5Response {
  /** Whether the server has a bridge token (the EA has been set up). */
  linked: boolean;
  /** Heard from the EA recently. */
  connected: boolean;
  state: Mt5State | null;
  deals?: Mt5Deal[];
}

export type BridgeTf = "M1" | "M5" | "M15" | "M30" | "H1" | "H4" | "D1";
export const BRIDGE_TFS: BridgeTf[] = ["M1", "M5", "M15", "M30", "H1", "H4", "D1"];

/** Rounds the EA's clock difference to whole quarter hours (broker zones are whole hours or halves). */
export const roundOffset = (sec: number) => Math.round(sec / 900) * 900;

/** Broker server seconds to UTC epoch ms. */
export const serverToUtcMs = (t: number, offsetSec: number) => (t - roundOffset(offsetSec)) * 1000;

export const isConnected = (state: Mt5State | null, now: number) =>
  Boolean(state && now - state.at < Math.max(150, (state.every || 60) * 2.5) * 1000);

export const isGold = (symbol: string) => /XAU|GOLD/i.test(symbol);

/**
 * Turns gold deals into closed journal trades, one per MT5 position once it is fully closed.
 * Exit is the volume-weighted exit price; P/L includes swap, commission and fees.
 */
export function pairDeals(deals: Mt5Deal[]): ClosedTrade[] {
  const byPos = new Map<number, Mt5Deal[]>();
  for (const d of deals) {
    if (!isGold(d.symbol)) continue;
    const list = byPos.get(d.position) ?? [];
    list.push(d);
    byPos.set(d.position, list);
  }
  const out: ClosedTrade[] = [];
  for (const [position, list] of byPos) {
    list.sort((a, b) => a.time - b.time || a.ticket - b.ticket);
    const ins = list.filter((d) => d.entry === "in");
    const outs = list.filter((d) => d.entry === "out" || d.entry === "out_by");
    if (!ins.length || !outs.length || list.some((d) => d.entry === "inout")) continue;
    const inVol = ins.reduce((a, d) => a + d.volume, 0);
    const outVol = outs.reduce((a, d) => a + d.volume, 0);
    if (outVol + 1e-9 < inVol) continue; // still partly open
    const wavg = (xs: Mt5Deal[], v: number) => xs.reduce((a, d) => a + d.price * d.volume, 0) / v;
    const money = list.reduce((a, d) => a + d.profit + d.swap + d.commission + (d.fee ?? 0), 0);
    const last = outs[outs.length - 1];
    out.push({
      id: `mt5-${position}`,
      symbol: "XAUUSD",
      side: ins[0].type === "buy" ? 1 : -1,
      lots: Math.round(inVol * 100) / 100,
      entry: wavg(ins, inVol),
      stop: null,
      target: null,
      openedAt: ins[0].time,
      exit: wavg(outs, outVol),
      pnl: Math.round(money * 100) / 100,
      closedAt: last.time,
      reason: last.reason === "sl" ? "stop" : last.reason === "tp" ? "target" : "manual",
      origin: "mt5",
      ...(ins[0].comment ? { note: ins[0].comment } : {}),
    });
  }
  return out.sort((a, b) => a.closedAt - b.closedAt);
}

// ---------- history upload ----------

export const historyRequestSchema = z.object({
  tf: z.enum(["M1", "M5", "M15", "M30", "H1", "H4", "D1"]),
  bars: z.number().int().min(100).max(500_000),
});

export interface HistoryJob {
  id: string;
  tf: BridgeTf;
  bars: number;
  requestedAt: number;
  sentAt?: number;
  total?: number;
  received?: number;
  symbol?: string;
  error?: string;
}

/** One uploaded chunk: [timeSec UTC, open, high, low, close][] */
export type BarTuple = [number, number, number, number, number];
