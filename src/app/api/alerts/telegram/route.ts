import { connection } from "next/server";
import { z } from "zod";
import { notifyEventSchema } from "@/lib/notify";
import { notify, notifyStatus } from "@/server/notify";
import { requireOwner } from "@/server/owner";
import { sendTelegram, TelegramError, telegramStatus } from "@/server/telegram";

/** Whether the server can relay alerts, and what it sent lately. Never returns the token, chat or passphrase. */
export async function GET() {
  await connection();
  return Response.json({ ...telegramStatus(), ...notifyStatus() }, { headers: { "Cache-Control": "no-store" } });
}

const plain = z.object({
  title: z.string().trim().min(1).max(80),
  message: z.string().trim().min(1).max(600),
  time: z.string().trim().max(60).optional(),
});
const structured = z.object({ event: notifyEventSchema, test: z.boolean().optional() });

export async function POST(request: Request) {
  await connection();
  const status = telegramStatus();
  if (!status.configured) return Response.json({ error: "Telegram is not set up on the server" }, { status: 503 });
  const denied = requireOwner(request);
  if (denied) return denied;
  const raw = (await request.json().catch(() => null)) as unknown;
  const ev = structured.safeParse(raw);
  if (ev.success) {
    // Events from the browser go through the same filters, quiet window and retries as the server's own.
    const r = await notify(ev.data.event, { force: ev.data.test, ownerChose: true });
    if (r === "failed") return Response.json({ error: "Telegram didn't take the message" }, { status: 502 });
    return Response.json({ ok: true, status: r });
  }
  const parsed = plain.safeParse(raw);
  if (!parsed.success) return Response.json({ error: "Bad alert" }, { status: 400 });
  const { title, message, time } = parsed.data;
  try {
    await sendTelegram(`Isobar · ${title}\n${message}${time ? `\n${time}` : ""}`);
    return Response.json({ ok: true });
  } catch (e) {
    const err = e instanceof TelegramError ? e : new TelegramError("Send failed", 502);
    return Response.json({ error: err.message }, { status: err.status });
  }
}
