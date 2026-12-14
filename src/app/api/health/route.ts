import { connection } from "next/server";
import { hub } from "@/server/hub";

/** Liveness plus feed and credit stats. Contains no secrets. */
export async function GET() {
  await connection();
  return Response.json({ ok: true, time: Date.now(), hub: hub().stats() });
}
