import { connection } from "next/server";
import { kv } from "@/server/kv";
import { readReleases } from "@/server/releases";

/** The app's releases (merged pull requests on GitHub), for the build timeline. Public: titles and dates only. */
export async function GET() {
  await connection();
  const data = await readReleases(kv());
  return Response.json(data, { headers: { "Cache-Control": "public, max-age=600" } });
}
