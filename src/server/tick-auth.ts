import "server-only";
import { env } from "./env";
import { sameSecret } from "./owner";

/** Null when the request carries "Authorization: Bearer <RUNNER_TICK_SECRET>"; otherwise the response to send. */
export function requireTickSecret(request: Request): Response | null {
  const secret = env().RUNNER_TICK_SECRET;
  if (!secret) return Response.json({ error: "RUNNER_TICK_SECRET isn't set on the server" }, { status: 503 });
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!sameSecret(given, secret)) return Response.json({ error: "Wrong tick secret" }, { status: 401 });
  return null;
}
