import { connection } from "next/server";

/** The build this server runs, for open tabs to compare with their own. */
export async function GET() {
  await connection();
  return Response.json(
    { build: process.env.NEXT_PUBLIC_BUILD_ID ?? null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
