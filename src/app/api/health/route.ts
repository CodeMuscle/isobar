import { connection } from "next/server";
import { hub } from "@/server/hub";
import { kvStatus } from "@/server/kv";
import { ownerPassphrase } from "@/server/owner";
import { env } from "@/server/env";
import { telegramStatus } from "@/server/telegram";
import { aiStatus } from "@/server/ai-brief";

/** Liveness plus feed and credit stats. Contains no secrets: the services report only whether they are set up. */
export async function GET() {
  await connection();
  return Response.json({
    ok: true,
    time: Date.now(),
    hub: hub().stats(),
    telegram: telegramStatus(),
    store: kvStatus(),
    passphraseSet: Boolean(ownerPassphrase()),
    runnerTickSet: Boolean(env().RUNNER_TICK_SECRET),
    ai: aiStatus(),
  });
}
