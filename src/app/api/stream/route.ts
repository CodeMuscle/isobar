import { connection } from "next/server";
import { hub } from "@/server/hub";

/** Server-Sent Events: one hub subscription per browser tab; upstream connections are shared. */
export async function GET(request: Request) {
  await connection(); // request-time only: never open upstream feeds during `next build`
  const encoder = new TextEncoder();
  const noop = () => {};
  let cleanup: () => void = noop;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };
      send("retry: 3000\n\n");
      let closedBeforeReady = false;
      const unsubscribe = hub().subscribe(
        (ev) => send(`data: ${JSON.stringify(ev)}\n\n`),
        () => (cleanup === noop ? (closedBeforeReady = true) : cleanup()),
      );
      // A data event (not an SSE comment) so the browser's watchdog can see the line is alive.
      const ping = setInterval(
        () => send(`data: ${JSON.stringify({ type: "ping", serverTime: Date.now() })}\n\n`),
        15_000,
      );
      cleanup = () => {
        clearInterval(ping);
        unsubscribe();
        cleanup = noop;
        try {
          controller.close();
        } catch {}
      };
      request.signal.addEventListener("abort", () => cleanup());
      if (closedBeforeReady) cleanup(); // server was already shutting down
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
