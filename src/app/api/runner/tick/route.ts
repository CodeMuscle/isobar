import { connection } from "next/server";
import { env } from "@/server/env";
import { kv, storeMissing } from "@/server/kv";
import { logger } from "@/server/log";
import { sameSecret } from "@/server/owner";
import { runTick } from "@/server/runner";

const log = logger("runner");

/**
 * One pass of the always-on strategy runner. A scheduler calls it every few minutes with
 * "Authorization: Bearer <RUNNER_TICK_SECRET>". It reads fresh gold bars, manages the runner's open
 * trades and opens new ones under the same rules as the browser runner.
 */
async function tick(request: Request) {
  await connection();
  const secret = env().RUNNER_TICK_SECRET;
  if (!secret) return Response.json({ error: "RUNNER_TICK_SECRET isn't set on the server" }, { status: 503 });
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!sameSecret(given, secret)) return Response.json({ error: "Wrong tick secret" }, { status: 401 });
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
