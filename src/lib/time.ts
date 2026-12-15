export const IST_OFFSET_MS = 330 * 60_000;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** A Date whose getUTC* fields read as IST wall-clock values. */
export const istFields = (ms: number) => new Date(ms + IST_OFFSET_MS);

export function formatIstTime(ms: number, seconds = false): string {
  const d = istFields(ms);
  const h = d.getUTCHours();
  return `${h % 12 || 12}:${pad(d.getUTCMinutes())}${seconds ? `:${pad(d.getUTCSeconds())}` : ""} ${h < 12 ? "AM" : "PM"}`;
}

export function formatIstDay(ms: number): string {
  const d = istFields(ms);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** "6 Jan 2020": for history that spans years. */
export function formatIstDate(ms: number): string {
  const d = istFields(ms);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export const istWeekday = (ms: number) => DAYS[istFields(ms).getUTCDay()];

/** Epoch ms of IST midnight for the IST day containing ms. */
export function istDayStart(ms: number): number {
  const d = istFields(ms);
  d.setUTCHours(0, 0, 0, 0);
  return d.getTime() - IST_OFFSET_MS;
}

export function splitDuration(ms: number) {
  let s = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(s / 86400);
  s %= 86400;
  const hours = Math.floor(s / 3600);
  s %= 3600;
  return { days, hours, minutes: Math.floor(s / 60), seconds: s % 60 };
}

export const pad2 = pad;

export function formatAge(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}
