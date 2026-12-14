import { connection } from "next/server";
import { isInstrumentId, isTimeframe } from "@/lib/instruments";
import { hub } from "@/server/hub";

export async function GET(request: Request) {
  await connection();
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("symbol");
  const tf = searchParams.get("tf");
  if (!isInstrumentId(id) || !isTimeframe(tf)) {
    return Response.json({ error: "symbol and tf are required" }, { status: 400 });
  }
  const data = await hub().getCandles(id, tf);
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
}
