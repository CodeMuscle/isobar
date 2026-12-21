import { z } from "zod";

/** Shared between the browser and the server: the kinds of event that can go to Telegram. */

export const NOTIFY_CATEGORIES = ["execution", "agent", "platform", "data", "lifecycle"] as const;
export type NotifyCategory = (typeof NOTIFY_CATEGORIES)[number];
export const NOTIFY_SEVERITIES = ["info", "warning", "critical"] as const;
export type NotifySeverity = (typeof NOTIFY_SEVERITIES)[number];

export const CATEGORY_LABELS: Record<NotifyCategory, string> = {
  execution: "Trade execution",
  agent: "AI and agents",
  platform: "Platform",
  data: "Market data",
  lifecycle: "Trade lifecycle",
};

export const severityRank = (s: NotifySeverity) => NOTIFY_SEVERITIES.indexOf(s);

export const notifyEventSchema = z.object({
  category: z.enum(NOTIFY_CATEGORIES),
  severity: z.enum(NOTIFY_SEVERITIES),
  /** Short headline, such as "Trade execution failure". */
  title: z.string().trim().min(1).max(80),
  /** Labelled facts, in order: Instrument, Strategy, Event, Status, Reason… */
  fields: z.array(z.tuple([z.string().max(40), z.string().max(300)])).max(12),
  /** What to do about it. */
  action: z.string().max(200).optional(),
  /** When it happened, epoch ms. Never made up: the time the event was recorded. */
  time: z.number(),
  /** Events with the same key inside the quiet window are sent once. */
  key: z.string().max(120).optional(),
});
export type NotifyEvent = z.infer<typeof notifyEventSchema>;

/** Plain-text Telegram message in the desk's format. Pure, so it is tested directly. */
export function formatEvent(e: NotifyEvent, timeText: string, repeats = 0): string {
  const head = `${e.severity === "critical" ? "🔴" : e.severity === "warning" ? "🟠" : "🔵"} ${e.title.toUpperCase()}`;
  const lines = [head, "", ...e.fields.map(([k, v]) => `${k}: ${v}`), `Time: ${timeText}`];
  if (repeats > 0) lines.push(`Repeated ${repeats} more time${repeats === 1 ? "" : "s"} since the last message.`);
  if (e.action) lines.push("", `Action: ${e.action}`);
  return lines.join("\n");
}
