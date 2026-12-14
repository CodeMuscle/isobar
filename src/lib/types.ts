export type InstrumentId = "XAUUSD" | "BTCUSD" | "WTOIL" | "USTEC";

/** Where a widget's data stands. The UI renders every state explicitly; it never invents numbers. */
export type FeedState =
  | "live" // streaming, recent tick
  | "delayed" // REST polling, within its expected interval
  | "closed" // market closed; showing last known price
  | "stale" // no update for longer than expected
  | "connecting" // waiting for first data
  | "disconnected" // upstream or browser stream down
  | "unconfigured"; // server is missing credentials for this source

export interface InstrumentSnapshot {
  id: InstrumentId;
  price: number | null;
  /** Reference price used for the change figure (previous close, or 24h open for crypto). */
  reference: number | null;
  referenceLabel: "prev close" | "24h" | "today";
  /** Epoch ms of the last price update from upstream. */
  updatedAt: number | null;
  marketOpen: boolean | null;
  state: FeedState;
  source: string;
  /** How long after updatedAt the client should consider this price stale. */
  staleAfterMs: number;
  message?: string;
}

export interface Candle {
  /** Bar open time, epoch seconds (UTC). */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export type Timeframe = "1m" | "5m" | "15m" | "1h";

export interface CandlesResponse {
  id: InstrumentId;
  tf: Timeframe;
  candles: Candle[];
  fetchedAt: number;
  source: string;
  stale: boolean;
  error?: string;
}

export type StreamEvent =
  | { type: "snapshot"; instruments: InstrumentSnapshot[]; serverTime: number }
  | { type: "update"; instrument: InstrumentSnapshot }
  | { type: "ping"; serverTime: number }
  /** The server is about to end this stream on purpose (platform time limit); reconnect now. */
  | { type: "rotate" };

export type Impact = "high" | "medium" | "low" | "holiday";

export interface CalendarEvent {
  id: string;
  /** Epoch ms (UTC). */
  time: number;
  currency: string;
  title: string;
  impact: Impact;
  forecast: string | null;
  previous: string | null;
  actual: string | null;
}

export interface CalendarResponse {
  events: CalendarEvent[];
  source: string;
  fetchedAt: number | null;
  stale: boolean;
  /** Whether the source publishes actual figures. */
  hasActuals: boolean;
  error?: string;
}

export type NewsTag = InstrumentId | "macro";

export interface NewsItem {
  id: string;
  /** Epoch ms (UTC). */
  time: number;
  headline: string;
  summary: string;
  source: string;
  url: string;
  tags: NewsTag[];
}

export interface NewsResponse {
  items: NewsItem[];
  source: string;
  fetchedAt: number | null;
  stale: boolean;
  configured: boolean;
  error?: string;
}
