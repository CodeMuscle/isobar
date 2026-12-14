import "server-only";
import { z } from "zod";

const int = (def: number) => z.coerce.number().int().nonnegative().default(def);

const schema = z.object({
  TWELVEDATA_API_KEY: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : undefined)),
  /** auto: try the WebSocket, fall back to REST polling for symbols the plan refuses. */
  TWELVEDATA_MODE: z.enum(["auto", "ws", "rest"]).default("auto"),
  /** Share of the account's per-minute credits this app may use (the other app needs the rest). */
  TWELVEDATA_CREDITS_PER_MINUTE: int(4),
  /** Share of the daily credits this app may use. 0 = no daily cap (paid plans). */
  TWELVEDATA_CREDITS_PER_DAY: int(400),
  /** Fastest REST price poll, whatever the budget allows. */
  TWELVEDATA_MIN_POLL_SECONDS: int(15),
  TWELVEDATA_REST_URL: z.string().url().default("https://api.twelvedata.com"),
  TWELVEDATA_WS_URL: z.string().url().default("wss://ws.twelvedata.com/v1/quotes/price"),
  TD_SYMBOL_XAUUSD: z.string().default("XAU/USD"),
  TD_SYMBOL_BTCUSD: z.string().default("BTC/USD"),
  TD_SYMBOL_WTOIL: z.string().default("WTI/USD"),
  TD_SYMBOL_USTEC: z.string().default("NDX"),
  BTC_SOURCE: z.enum(["coinbase", "twelvedata"]).default("coinbase"),
  COINBASE_WS_URL: z.string().url().default("wss://ws-feed.exchange.coinbase.com"),
  COINBASE_REST_URL: z.string().url().default("https://api.exchange.coinbase.com"),
  COINBASE_PRODUCT: z.string().default("BTC-USD"),
  CALENDAR_PROVIDER: z.enum(["forexfactory"]).default("forexfactory"),
  CALENDAR_FF_URLS: z
    .string()
    .default(
      "https://nfs.faireconomy.media/ff_calendar_thisweek.json,https://nfs.faireconomy.media/ff_calendar_nextweek.json",
    ),
  CALENDAR_REFRESH_SECONDS: int(900),
  /** Close upstream connections after this long with no browser connected. */
  IDLE_SHUTDOWN_SECONDS: int(300),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;
export function env(): Env {
  if (!cached) cached = schema.parse(process.env);
  return cached;
}

/** For tests. */
export const parseEnv = (input: Record<string, string | undefined>) => schema.parse(input);
