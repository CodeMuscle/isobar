import "server-only";
import { z } from "zod";

const int = (def: number) => z.coerce.number().int().nonnegative().default(def);

const optionalSecret = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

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
  /**
   * Where the instruments in FEED_INSTRUMENTS get prices. biquote is free and needs no key;
   * alltick needs ALLTICK_TOKEN; twelvedata needs TWELVEDATA_API_KEY (and a paid plan for oil and indices).
   */
  FEED_SOURCE: z.enum(["biquote", "alltick", "twelvedata"]).default("biquote"),
  FEED_INSTRUMENTS: z.string().default("XAUUSD,WTOIL,USTEC"),
  BIQUOTE_URL: z.string().url().default("https://biquote.io"),
  BIQUOTE_HUB_PATH: z.string().default("/hubs/tick"),
  /** Quote polling interval used only while the stream is quiet for a symbol. */
  BIQUOTE_POLL_MS: z.coerce.number().int().min(250).default(1000),
  /** biquote symbol names, comma-separated; the first one biquote quotes is used. */
  BIQUOTE_SYMBOL_XAUUSD: z.string().default("XAUUSD,GOLD"),
  BIQUOTE_SYMBOL_BTCUSD: z.string().default("BTCUSD"),
  BIQUOTE_SYMBOL_WTOIL: z.string().default("USOIL,XTIUSD,WTI,USOUSD"),
  BIQUOTE_SYMBOL_USTEC: z.string().default("USTEC,NAS100,US100,NDX100"),
  // Context markets for the DXY and Correlations pages. Comma lists: the first name biquote quotes wins.
  BIQUOTE_SYMBOL_DXY: z.string().default("DXY,USDX,DX,USDIDX,DOLLAR.IDX"),
  BIQUOTE_SYMBOL_XAGUSD: z.string().default("XAGUSD,SILVER"),
  BIQUOTE_SYMBOL_US500: z.string().default("US500,SPX500,SP500,US500.cash"),
  BIQUOTE_SYMBOL_US10Y: z.string().default("US10Y,UST10Y,TNOTE,US10YR"),
  BIQUOTE_SYMBOL_US2Y: z.string().default("US2Y,UST02Y,US02Y"),
  ALLTICK_TOKEN: optionalSecret,
  ALLTICK_WS_URL: z.string().url().default("wss://quote.alltick.co/quote-b-ws-api"),
  ALLTICK_REST_URL: z.string().url().default("https://quote.alltick.co"),
  ALLTICK_KLINE_PATH: z.string().default("/quote-b-api/kline"),
  /** Free plan: one REST request every 10 seconds and 1,000 a day. */
  ALLTICK_REST_MIN_GAP_SECONDS: int(10),
  ALLTICK_REST_PER_DAY: int(900),
  /** AllTick product codes, comma-separated; later codes are tried if AllTick refuses earlier ones. */
  ALLTICK_CODE_XAUUSD: z.string().default("XAUUSD,GOLD"),
  ALLTICK_CODE_BTCUSD: z.string().default("BTCUSDT"),
  ALLTICK_CODE_WTOIL: z.string().default("USOIL"),
  ALLTICK_CODE_USTEC: z.string().default("NAS100,US100,USTEC"),
  /** Finnhub key for market news headlines. */
  FINNHUB_API_KEY: optionalSecret,
  // Telegram alerts: a bot token from BotFather and the chat the bot posts to.
  TELEGRAM_BOT_TOKEN: optionalSecret,
  TELEGRAM_CHAT_ID: z.string().trim().default(""),
  TELEGRAM_API_URL: z.string().url().default("https://api.telegram.org"),
  /** Lowest severity of platform events sent to Telegram: info, warning or critical. */
  TELEGRAM_ALERT_MIN_SEVERITY: z.enum(["info", "warning", "critical"]).catch("warning").default("warning"),
  /** Comma-separated categories to send (execution, agent, platform, data, lifecycle). Empty sends all. */
  TELEGRAM_ALERT_CATEGORIES: z.string().trim().default(""),
  /**
   * The owner passphrase. Browsers send it to relay Telegram alerts, sync between devices and
   * read the MT5 bridge. ALERT_PASSPHRASE is the older name and still works.
   */
  ISOBAR_PASSPHRASE: optionalSecret,
  /**
   * Lets a scheduler (the GitHub Actions workflow, or any cron service) run one pass of the server
   * strategy runner: it sends this as a bearer token to POST /api/runner/tick. Unset: no server runner.
   */
  RUNNER_TICK_SECRET: optionalSecret,
  ALERT_PASSPHRASE: optionalSecret,
  // Key-value store for sync and the MT5 bridge: Upstash Redis REST. The Vercel Marketplace
  // integration sets KV_REST_API_*; a database made on upstash.com gives UPSTASH_REDIS_REST_*.
  KV_REST_API_URL: optionalSecret,
  KV_REST_API_TOKEN: optionalSecret,
  UPSTASH_REDIS_REST_URL: optionalSecret,
  UPSTASH_REDIS_REST_TOKEN: optionalSecret,
  /** "memory" keeps the store in this process (tests and local trials; lost on restart). */
  KV_DRIVER: z.enum(["auto", "memory"]).default("auto"),
  // AI market brief. Claude, Gemini and Groq are tried in that order, whichever have keys; if one
  // fails or is out of quota, the next writes it.
  ANTHROPIC_API_KEY: optionalSecret,
  ANTHROPIC_MODEL: z.string().trim().default("claude-opus-5-5"),
  GEMINI_API_KEY: optionalSecret,
  /** Empty: pick the newest Flash model the key can use. */
  GEMINI_MODEL: z.string().trim().default(""),
  GEMINI_API_URL: z.string().url().default("https://generativelanguage.googleapis.com"),
  /** Free key from console.groq.com; no card or Google Cloud project needed. */
  GROQ_API_KEY: optionalSecret,
  /** Empty: pick the best open model the key can use. */
  GROQ_MODEL: z.string().trim().default(""),
  GROQ_API_URL: z.string().url().default("https://api.groq.com/openai/v1"),
  /** Minutes between AI briefs; every visitor shares the same one. */
  BRIEF_REFRESH_MINUTES: int(30),
  FINNHUB_REST_URL: z.string().url().default("https://finnhub.io/api/v1"),
  NEWS_CATEGORIES: z.string().default("general,forex,crypto"),
  NEWS_REFRESH_SECONDS: int(60),
  BTC_SOURCE: z.enum(["coinbase", "biquote", "alltick", "twelvedata"]).default("coinbase"),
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
  /**
   * End each browser stream after this many seconds so the browser reconnects before a
   * serverless time limit. Defaults to 280 on Vercel (limit 300) and 0 (never) elsewhere.
   */
  STREAM_ROTATE_SECONDS: z.coerce
    .number()
    .int()
    .nonnegative()
    .default(process.env.VERCEL ? 280 : 0),
  /** Close upstream connections after this long with no browser connected. */
  IDLE_SHUTDOWN_SECONDS: int(300),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  /** "owner/name" of this app's GitHub repository, for the build timeline. Vercel sets the parts itself. */
  GITHUB_REPO: z
    .string()
    .trim()
    .regex(/^[\w.-]+\/[\w.-]+$/)
    .optional()
    .catch(undefined)
    .transform(
      (v) =>
        v ??
        (process.env.VERCEL_GIT_REPO_OWNER && process.env.VERCEL_GIT_REPO_SLUG
          ? `${process.env.VERCEL_GIT_REPO_OWNER}/${process.env.VERCEL_GIT_REPO_SLUG}`
          : undefined),
    ),
  GITHUB_API_URL: z.string().url().default("https://api.github.com"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;
export function env(): Env {
  if (!cached) cached = schema.parse(process.env);
  return cached;
}

/** For tests. */
export const parseEnv = (input: Record<string, string | undefined>) => schema.parse(input);
