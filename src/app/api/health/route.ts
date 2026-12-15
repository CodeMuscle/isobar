import { connection } from "next/server";
import { hub } from "@/server/hub";
import { telegramStatus } from "@/server/telegram";

/** Liveness plus feed and credit stats. Contains no secrets: Telegram reports only whether it is set up. */
export async function GET() {
  await connection();
  return Response.json({ ok: true, time: Date.now(), hub: hub().stats(), telegram: telegramStatus() });
}
