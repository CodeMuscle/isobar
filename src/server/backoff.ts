/** Exponential backoff with full jitter, capped. */
export function backoffMs(attempt: number, baseMs = 1_000, capMs = 60_000, rand = Math.random) {
  const ceiling = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.round(ceiling / 2 + (rand() * ceiling) / 2);
}
