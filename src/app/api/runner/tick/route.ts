import { connection } from "next/server";
import { kv, storeMissing } from "@/server/kv";
import { logger } from "@/server/log";
import { runTick } from "@/server/runner";
import { requireTickSecret } from "@/server/tick-auth";

const log = logger("runner");

/**
 * One pass of the always-on strategy runner. A scheduler calls it every few minutes with
 * "Authorization: Bearer <RUNNER_TICK_SECRET>". It reads fresh gold bars, manages the runner's open
 * trades and opens new ones under the same rules as the browser runner.
 */
async function tick(request: Request) {
  await connection();
  const denied = requireTickSecret(request);
  if (denied) return denied;
  if (!kv()) return storeMissing();
  try {
    return Response.json(await runTick(), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    log.error("tick failed", { error: e instanceof Error ? e.message : String(e) });
    return Response.json({ error: e instanceof Error ? e.message : "Tick failed" }, { status: 502 });
  }
}

export const POST = tick;
export const GET = tick;
