import { connection } from "next/server";
import { getMarkets } from "@/server/markets";

export async function GET() {
  await connection();
  return Response.json(await getMarkets(), { headers: { "Cache-Control": "no-store" } });
}
