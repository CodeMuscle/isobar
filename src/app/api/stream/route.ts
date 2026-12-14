import { connection } from "next/server";
import { env } from "@/server/env";
import { hub } from "@/server/hub";

/**
 * Serverless hosts (Vercel) cap how long one request may run. The stream hands the browser a
 * fresh connection before that limit (STREAM_ROTATE_SECONDS); on a long-running server it is 0
 * and the stream stays open.
 */
export const maxDuration = 300;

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
      const rotateAfter = env().STREAM_ROTATE_SECONDS;
      if (rotateAfter > 0) {
        const rotate = setTimeout(() => {
          send(`data: ${JSON.stringify({ type: "rotate" })}\n\n`);
          cleanup();
        }, rotateAfter * 1000);
        const prev = cleanup;
        cleanup = () => {
          clearTimeout(rotate);
          prev();
        };
      }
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
