import { connection } from "next/server";
import { mt5PushSchema } from "@/lib/mt5";
import { kv, KvError, storeMissing } from "@/server/kv";
import { logger } from "@/server/log";
import { acceptPush, bridgeTokenOk } from "@/server/mt5";

const log = logger("mt5");
const MAX_BYTES = 1_500_000;

/**
 * Heartbeat from the IsobarBridge Expert Advisor: account, open positions and new deals.
 * Read-only: nothing here can place, change or close an order.
 */
export async function POST(request: Request) {
  await connection();
  const store = kv();
  if (!store) return storeMissing();
  try {
    if (!(await bridgeTokenOk(store, request.headers.get("x-bridge-token"))))
      return Response.json({ error: "Unknown bridge token" }, { status: 401 });
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES)
      return Response.json({ error: "Too large" }, { status: 413 });
    const parsed = mt5PushSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      log.warn("bad push", { issue: parsed.error.issues[0]?.path.join(".") });
      return Response.json({ error: "Bad report", at: parsed.error.issues[0]?.path.join(".") }, { status: 400 });
    }
    const history = await acceptPush(store, parsed.data, Date.now());
    return Response.json(history ? { ok: true, history } : { ok: true });
  } catch (e) {
    return Response.json({ error: e instanceof KvError ? e.message : "Store error" }, { status: 502 });
  }
}
