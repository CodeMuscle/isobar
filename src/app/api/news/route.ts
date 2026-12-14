import { connection } from "next/server";
import { getNews } from "@/server/news/service";

export async function GET() {
  await connection(); // always run at request time; the service has its own cache
  const data = await getNews();
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
}
