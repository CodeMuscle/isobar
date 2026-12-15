import { connection } from "next/server";
import { z } from "zod";
import { passphraseLocked, passphraseOk, sendTelegram, TelegramError, telegramStatus } from "@/server/telegram";

/** Whether the server can relay alerts. Never returns the token, chat or passphrase. */
export async function GET() {
  await connection();
  return Response.json(telegramStatus(), { headers: { "Cache-Control": "no-store" } });
}

const body = z.object({
  title: z.string().trim().min(1).max(80),
  message: z.string().trim().min(1).max(600),
  time: z.string().trim().max(60).optional(),
});

export async function POST(request: Request) {
  await connection();
  const status = telegramStatus();
  if (!status.configured) return Response.json({ error: "Telegram is not set up on the server" }, { status: 503 });
  if (!status.passphraseSet)
    return Response.json({ error: "Set ALERT_PASSPHRASE on the server first" }, { status: 503 });
  if (passphraseLocked())
    return Response.json({ error: "Too many wrong passphrases; try again in 10 minutes" }, { status: 429 });
  if (!passphraseOk(request.headers.get("x-alert-passphrase")))
    return Response.json({ error: "Wrong alert passphrase" }, { status: 401 });
  const parsed = body.safeParse(await request.json().catch(() => null));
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
