import { connection } from "next/server";
import { z } from "zod";
import { historyRequestSchema } from "@/lib/mt5";
import { kv, KvError, storeMissing } from "@/server/kv";
import { acceptChunk, bridgeTokenOk, clearJob, readChunk, readJob, startJob } from "@/server/mt5";
import { requireOwner } from "@/server/owner";

const storeDown = (e: unknown) =>
  Response.json({ error: e instanceof KvError ? e.message : "Store error" }, { status: 502 });

/** Owner: the current download job, or ?id=&chunk=n for one chunk of its bars. */
export async function GET(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  const store = kv();
  if (!store) return storeMissing();
  const q = new URL(request.url).searchParams;
  try {
    const job = await readJob(store);
    if (!q.has("chunk")) return Response.json({ job });
    const n = Number(q.get("chunk"));
    if (!job || job.id !== q.get("id") || !Number.isInteger(n) || n < 0)
      return Response.json({ error: "No such chunk" }, { status: 404 });
    const bars = await readChunk(store, job.id, n);
    return bars ? Response.json({ bars }) : Response.json({ error: "Not uploaded yet" }, { status: 404 });
  } catch (e) {
    return storeDown(e);
  }
}

const chunkSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{12}$/),
  seq: z.number().int().min(0).max(1000),
  total: z.number().int().min(0).max(1000),
  symbol: z.string().max(40),
  offset: z.number(),
  bars: z.array(z.array(z.number())).max(20_000),
  error: z.string().max(200).optional(),
});

/**
 * Two callers: the owner's browser asks for a download ({tf, bars}); the EA uploads a chunk of bars
 * (X-Bridge-Token, {id, seq, total, …}).
 */
export async function POST(request: Request) {
  await connection();
  const store = kv();
  if (!store) return storeMissing();
  const body = await request.json().catch(() => null);
  try {
    if (request.headers.has("x-bridge-token")) {
      if (!(await bridgeTokenOk(store, request.headers.get("x-bridge-token"))))
        return Response.json({ error: "Unknown bridge token" }, { status: 401 });
      const c = chunkSchema.safeParse(body);
      if (!c.success) return Response.json({ error: "Bad chunk" }, { status: 400 });
      const r = await acceptChunk(store, c.data);
      return r === "ok" ? Response.json({ ok: true }) : Response.json({ error: "No such job" }, { status: 404 });
    }
    const denied = requireOwner(request);
    if (denied) return denied;
    const p = historyRequestSchema.safeParse(body);
    if (!p.success) return Response.json({ error: "Pick a timeframe and 100 to 500,000 bars" }, { status: 400 });
    return Response.json({ job: await startJob(store, p.data.tf, p.data.bars, Date.now()) });
  } catch (e) {
    return storeDown(e);
  }
}

/** Owner: forget the job and its uploaded chunks (after the browser has saved them). */
export async function DELETE(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  const store = kv();
  if (!store) return storeMissing();
  try {
    await clearJob(store);
    return Response.json({ ok: true });
  } catch (e) {
    return storeDown(e);
  }
}
