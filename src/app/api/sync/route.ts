import { connection } from "next/server";
import { z } from "zod";
import { kv, KvError, storeMissing } from "@/server/kv";
import { requireOwner } from "@/server/owner";

const VER = "isobar:sync:ver";
const DATA = "isobar:sync:data";
const TTL = 400 * 86400;
const MAX_BYTES = 2_000_000;

const storeDown = (e: unknown) =>
  Response.json({ error: e instanceof KvError ? e.message : "Store error" }, { status: 502 });

/**
 * The encrypted copy of your browser data. The server can't read it: browsers seal it with a key made
 * from your passphrase before sending. ?since=<version> returns the data only if it changed.
 */
export async function GET(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  const store = kv();
  if (!store) return storeMissing();
  const since = Number(new URL(request.url).searchParams.get("since") ?? "-1");
  try {
    const version = Number((await store.get(VER)) ?? 0);
    if (version === since) return Response.json({ version, changed: false });
    const [v, data] = await store.mget([VER, DATA]);
    return Response.json({ version: Number(v ?? 0), changed: true, data: data ?? null });
  } catch (e) {
    return storeDown(e);
  }
}

const putBody = z.object({ base: z.number().int().nonnegative(), data: z.string().startsWith("v1.").max(MAX_BYTES) });

/** Replaces the copy only if nobody else wrote since `base`; otherwise 409 with the current version. */
export async function PUT(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  const store = kv();
  if (!store) return storeMissing();
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES + 1000)
    return Response.json({ error: "Too much data to sync" }, { status: 413 });
  const parsed = putBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bad sync data" }, { status: 400 });
  try {
    const r = await store.casWrite(VER, DATA, parsed.data.base, parsed.data.data, TTL, Date.now());
    return Response.json({ version: r.version }, { status: r.ok ? 200 : 409 });
  } catch (e) {
    return storeDown(e);
  }
}

/** Deletes the server copy. Each browser keeps its own data. */
export async function DELETE(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  const store = kv();
  if (!store) return storeMissing();
  try {
    await store.del(VER, DATA);
    return Response.json({ ok: true });
  } catch (e) {
    return storeDown(e);
  }
}
