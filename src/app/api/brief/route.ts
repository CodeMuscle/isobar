import { connection } from "next/server";
import { getAiBrief } from "@/server/ai-brief";

/** The shared AI-written gold brief. Everyone gets the same cached copy; nobody can force a rewrite. */
export async function GET() {
  await connection();
  return Response.json(await getAiBrief(), { headers: { "Cache-Control": "no-store" } });
}
