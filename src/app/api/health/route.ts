import { connection } from "next/server";
import { hub } from "@/server/hub";
import { kvStatus } from "@/server/kv";
import { clientOf, ownerPassphrase, passphraseHeader, passphraseLocked, passphraseOk } from "@/server/owner";
import { env } from "@/server/env";
import { telegramStatus } from "@/server/telegram";
import { aiStatus } from "@/server/ai-brief";
import { tickCadence } from "@/server/runner";

function keysSet() {
  const e = env();
  const set = (v: string | undefined) => Boolean(v);
  return {
    store: set(e.KV_REST_API_URL ?? e.UPSTASH_REDIS_REST_URL) && set(e.KV_REST_API_TOKEN ?? e.UPSTASH_REDIS_REST_TOKEN),
    ISOBAR_PASSPHRASE: Boolean(ownerPassphrase()),
    RUNNER_TICK_SECRET: set(e.RUNNER_TICK_SECRET),
    TELEGRAM_BOT_TOKEN: set(e.TELEGRAM_BOT_TOKEN),
    TELEGRAM_CHAT_ID: set(e.TELEGRAM_CHAT_ID),
    GROQ_API_KEY: set(e.GROQ_API_KEY),
    GEMINI_API_KEY: set(e.GEMINI_API_KEY),
    ANTHROPIC_API_KEY: set(e.ANTHROPIC_API_KEY),
    FINNHUB_API_KEY: set(e.FINNHUB_API_KEY),
    TWELVEDATA_API_KEY: set(e.TWELVEDATA_API_KEY),
    ALLTICK_TOKEN: set(e.ALLTICK_TOKEN),
  };
}

/**
 * Liveness plus feed and credit stats, for anyone. Contains no secrets. With the owner passphrase it also says which
 * keys are set (true or false, never a value), whether Telegram is set up and when the always-on runner last ran:
 * setup details an outsider has no use for.
 */
export async function GET(request: Request) {
  await connection();
  const given = passphraseHeader(request);
  const client = clientOf(request);
  const owner = given !== null && !passphraseLocked(Date.now(), client) && passphraseOk(given, client);
  return Response.json(
    {
      ok: true,
      time: Date.now(),
      hub: hub().stats(),
      store: kvStatus(),
      passphraseSet: Boolean(ownerPassphrase()),
      // The brief already names who writes it.
      ai: aiStatus(),
      ...(owner
        ? {
            owner: true,
            // Long random passphrases are what make guessing hopeless; the Config page warns below 16 characters.
            passphraseShort: (ownerPassphrase()?.length ?? 0) < 16,
            telegram: telegramStatus(),
            runnerTickSet: Boolean(env().RUNNER_TICK_SECRET),
            keys: keysSet(),
            // When the always-on runner last checked the market, and the gaps between its recent checks (minutes).
            runner: await tickCadence().catch(() => null),
          }
        : {}),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
