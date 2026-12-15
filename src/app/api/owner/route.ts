import { connection } from "next/server";
import { requireOwner } from "@/server/owner";

/** Checks a passphrase without doing anything else. Wrong guesses count towards the lockout. */
export async function GET(request: Request) {
  await connection();
  return requireOwner(request) ?? Response.json({ ok: true });
}
