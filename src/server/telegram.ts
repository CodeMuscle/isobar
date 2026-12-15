import "server-only";
import { timingSafeEqual } from "node:crypto";
import { joinUrl } from "@/lib/url";
import { env } from "./env";
import { logger, redact } from "./log";

const log = logger("telegram");

const PER_MINUTE = 20;
const PER_DAY = 500;

const FAIL_WINDOW_MS = 10 * 60_000;
const MAX_FAILS = 10;

interface State {
  minute: number[];
  day: { day: number; count: number };
  /** Times of wrong passphrases, so guessing is throttled. */
  fails: number[];
}
const g = globalThis as unknown as { __telegram?: State };
const state: State = (g.__telegram ??= { minute: [], day: { day: 0, count: 0 }, fails: [] });
state.fails ??= [];

export function telegramStatus() {
  const cfg = env();
  return {
    configured: Boolean(cfg.TELEGRAM_BOT_TOKEN && cfg.TELEGRAM_CHAT_ID),
    passphraseSet: Boolean(cfg.ALERT_PASSPHRASE),
  };
}

/** True while too many wrong passphrases have been tried recently (on this server instance). */
export function passphraseLocked(now = Date.now()): boolean {
  state.fails = state.fails.filter((t) => now - t < FAIL_WINDOW_MS);
  return state.fails.length >= MAX_FAILS;
}

/** Constant-time check of the passphrase a browser sent; wrong ones count towards the lockout. */
export function passphraseOk(given: string | null): boolean {
  const want = env().ALERT_PASSPHRASE;
  if (!want) return false;
  const a = Buffer.from(given ?? "");
  const b = Buffer.from(want);
  const ok = a.length === b.length && timingSafeEqual(a, b);
  if (!ok) {
    state.fails.push(Date.now());
    log.warn("wrong alert passphrase");
  }
  return ok;
}

export class TelegramError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

/** Posts plain text to the configured chat, within per-minute and per-day caps. */
export async function sendTelegram(text: string): Promise<void> {
  const cfg = env();
  if (!cfg.TELEGRAM_BOT_TOKEN || !cfg.TELEGRAM_CHAT_ID)
    throw new TelegramError("Telegram is not set up on the server", 503);
  const now = Date.now();
  state.minute = state.minute.filter((t) => now - t < 60_000);
  const day = Math.floor(now / 864e5);
  if (state.day.day !== day) state.day = { day, count: 0 };
  if (state.minute.length >= PER_MINUTE || state.day.count >= PER_DAY)
    throw new TelegramError("Too many alerts; try again shortly", 429);
  state.minute.push(now);
  state.day.count++;
  const url = joinUrl(cfg.TELEGRAM_API_URL, `/bot${cfg.TELEGRAM_BOT_TOKEN}/sendMessage`);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: cfg.TELEGRAM_CHAT_ID,
        text: text.slice(0, 4000),
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
  } catch (e) {
    log.warn("send failed", { error: redact(String(e)) });
    throw new TelegramError("Can't reach Telegram", 502);
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { description?: string } | null;
    const why = body?.description ?? `HTTP ${res.status}`;
    log.warn("send refused", { status: res.status, why: redact(why) });
    throw new TelegramError(`Telegram refused the message: ${redact(why)}`, 502);
  }
}
