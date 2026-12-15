import { connection } from "next/server";
import { kv, KvError, storeMissing } from "@/server/kv";
import { readBridge } from "@/server/mt5";
import { requireOwner } from "@/server/owner";

/** Your MT5 account as the bridge last reported it. ?deals=1 adds the closed deals. Owner only. */
export async function GET(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  const store = kv();
  if (!store) return storeMissing();
  try {
    const withDeals = new URL(request.url).searchParams.get("deals") === "1";
    return Response.json(await readBridge(store, withDeals, Date.now()), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof KvError ? e.message : "Store error" }, { status: 502 });
  }
}
