import { connection } from "next/server";
import { decodeBars, encodeBars, MAX_MONTH_BARS, monthOf, MONTH_RE } from "@/lib/review";
import { kv, KvError, storeMissing } from "@/server/kv";
import { passphraseHeader, requireOwner } from "@/server/owner";
import { readIndex, readMonth, saveBars } from "@/server/review";
import { requireTickSecret } from "@/server/tick-auth";

const MAX_BYTES = 3_500_000;
const storeDown = (e: unknown) =>
  Response.json({ error: e instanceof KvError ? e.message : "Store error" }, { status: 502 });

/** The review job (tick secret) or the owner (passphrase). */
const allowed = (request: Request) =>
  request.headers.has("authorization") && !passphraseHeader(request)
    ? requireTickSecret(request)
    : requireOwner(request);

/** No month: the stored months and their bar counts. ?month=2026-11: that month's 5M bars, one per line. */
export async function GET(request: Request) {
  await connection();
  const denied = allowed(request);
  if (denied) return denied;
  const store = kv();
  if (!store) return storeMissing();
  const month = new URL(request.url).searchParams.get("month");
  try {
    if (!month) return Response.json({ index: await readIndex(store) }, { headers: { "Cache-Control": "no-store" } });
    if (!MONTH_RE.test(month)) return Response.json({ error: "month is YYYY-MM" }, { status: 400 });
    return new Response(encodeBars(await readMonth(store, month)), {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch (e) {
    return storeDown(e);
  }
}

/** Owner: adds one month of 5M bars ("time,open,high,low,close" lines) to the history. */
export async function PUT(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  const store = kv();
  if (!store) return storeMissing();
  const month = new URL(request.url).searchParams.get("month") ?? "";
  if (!MONTH_RE.test(month)) return Response.json({ error: "month is YYYY-MM" }, { status: 400 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES)
    return Response.json({ error: "Too much data" }, { status: 413 });
  const bars = decodeBars(await request.text());
  if (!bars || !bars.length || bars.length > MAX_MONTH_BARS || bars.some((b) => monthOf(b.time) !== month))
    return Response.json(
      { error: `Send 5M bars of ${month} only, one "time,open,high,low,close" per line` },
      { status: 400 },
    );
  try {
    const index = await saveBars(store, bars);
    return Response.json({ ok: true, bars: index[month] ?? 0 });
  } catch (e) {
    return storeDown(e);
  }
}
