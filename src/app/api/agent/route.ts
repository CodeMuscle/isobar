import { connection } from "next/server";
import { agentRequestSchema, type AgentStreamEvent } from "@/lib/agent";
import { agentRateLimit, askAgent } from "@/server/agent";
import { aiProviders } from "@/server/ai-brief";
import { requireOwner } from "@/server/owner";

export const maxDuration = 60;

/** Whether the agent can answer. Names the providers that have a key, never the keys. */
export async function GET() {
  await connection();
  return Response.json({ providers: aiProviders() }, { headers: { "Cache-Control": "no-store" } });
}

/**
 * One reply from the agent. Owner only: it reads the paper account and can suggest trades.
 * With `stream: true` the answer is newline-delimited JSON: progress events while the agent
 * works (which provider, which tool), then one `done` or `error` event.
 */
export async function POST(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  const parsed = agentRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
  const { messages, context, focus, provider, scope, ops, stream } = parsed.data;
  if (messages[messages.length - 1].role !== "user")
    return Response.json({ error: "The last message must be yours" }, { status: 400 });
  const limited = agentRateLimit();
  if (limited) return Response.json({ error: limited }, { status: 429 });

  if (!stream) {
    const out = await askAgent(messages, context, Date.now(), { focus, provider, scope, ops });
    if ("error" in out) return Response.json({ error: out.error }, { status: out.status });
    return Response.json(out, { headers: { "Cache-Control": "no-store" } });
  }

  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (e: AgentStreamEvent) => {
        if (!open) return;
        try {
          controller.enqueue(enc.encode(`${JSON.stringify(e)}\n`));
        } catch {
          // The browser went away; the answer is still worked out but goes nowhere.
          open = false;
        }
      };
      const out = await askAgent(messages, context, Date.now(), { focus, provider, scope, ops, onEvent: send });
      send("error" in out ? { type: "error", error: out.error, status: out.status } : { type: "done", reply: out });
      if (open) controller.close();
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
