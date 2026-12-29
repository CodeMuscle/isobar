import { connection } from "next/server";
import { historyShortfall, reviewReportSchema } from "@/lib/review";
import { kv, KvError, storeMissing } from "@/server/kv";
import { requireOwner } from "@/server/owner";
import { readIndex, readPreviousReport, readReport, saveReport } from "@/server/review";
import { requireTickSecret } from "@/server/tick-auth";

const MAX_BYTES = 1_000_000;
const storeDown = (e: unknown) =>
  Response.json({ error: e instanceof KvError ? e.message : "Store error" }, { status: 502 });

/** Owner: the latest strategy review, the one before it, and the stored history's months. */
export async function GET(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  const store = kv();
  if (!store) return storeMissing();
  try {
    const [report, previous, index] = await Promise.all([
      readReport(store),
      readPreviousReport(store),
      readIndex(store),
    ]);
    return Response.json({ report, previous, index }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return storeDown(e);
  }
}

/** The daily review job (Bearer RUNNER_TICK_SECRET) stores its report. */
export async function POST(request: Request) {
  await connection();
  const denied = requireTickSecret(request);
  if (denied) return denied;
  const store = kv();
  if (!store) return storeMissing();
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES)
    return Response.json({ error: "Too much data" }, { status: 413 });
  const parsed = reviewReportSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bad report" }, { status: 400 });
  const short = historyShortfall(parsed.data);
  if (short) return Response.json({ error: short }, { status: 422 });
  try {
    await saveReport(store, parsed.data);
    return Response.json({ ok: true });
  } catch (e) {
    return storeDown(e);
  }
}
