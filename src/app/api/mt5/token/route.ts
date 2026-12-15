import { connection } from "next/server";
import { kv, KvError, storeMissing } from "@/server/kv";
import { newBridgeToken, unlinkBridge } from "@/server/mt5";
import { requireOwner } from "@/server/owner";

const storeDown = (e: unknown) =>
  Response.json({ error: e instanceof KvError ? e.message : "Store error" }, { status: 502 });

/** Makes a new bridge token for the EA. Shown once; the server keeps only its hash. Replaces any old one. */
export async function POST(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  const store = kv();
  if (!store) return storeMissing();
  try {
    return Response.json({ token: await newBridgeToken(store) });
  } catch (e) {
    return storeDown(e);
  }
}

/** Disconnects the EA: deletes its token and the last account report. Imported deals stay in your journal. */
export async function DELETE(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  const store = kv();
  if (!store) return storeMissing();
  try {
    await unlinkBridge(store);
    return Response.json({ ok: true });
  } catch (e) {
    return storeDown(e);
  }
}
