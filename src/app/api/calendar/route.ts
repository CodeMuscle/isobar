import { connection } from "next/server";
import { getCalendar } from "@/server/calendar/service";

export async function GET() {
  await connection(); // always run at request time; the service has its own cache
  const data = await getCalendar();
  return Response.json(data, { headers: { "Cache-Control": "no-store" } });
}
