import { connection } from "next/server";
import { agentRequestSchema } from "@/lib/agent";
import { agentRateLimit, askAgent } from "@/server/agent";
import { aiProviders } from "@/server/ai-brief";
import { requireOwner } from "@/server/owner";

export const maxDuration = 60;

/** Whether the agent can answer. Names the providers that have a key, never the keys. */
export async function GET() {
  await connection();
  return Response.json({ providers: aiProviders() }, { headers: { "Cache-Control": "no-store" } });
}

/** One reply from the agent. Owner only: it reads the paper account and can suggest trades. */
export async function POST(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  const parsed = agentRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  const { messages, context, focus, provider } = parsed.data;
  if (messages[messages.length - 1].role !== "user")
    return Response.json({ error: "The last message must be yours" }, { status: 400 });
  const limited = agentRateLimit();
  if (limited) return Response.json({ error: limited }, { status: 429 });
  const out = await askAgent(messages, context, Date.now(), { focus, provider });
  if ("error" in out) return Response.json({ error: out.error }, { status: out.status });
  return Response.json(out, { headers: { "Cache-Control": "no-store" } });
}
