/**
 * Budgets Twelve Data API credits for this app. The account is shared with another app, so this
 * app spends at most its configured share per minute and per UTC day, and it also backs off
 * whenever Twelve Data reports the account itself is out of credits.
 */
export class CreditLimiter {
  private minuteWindow = 0;
  private usedThisMinute = 0;
  private day = "";
  private usedToday = 0;
  private blockedUntil = 0;

  constructor(
    private readonly perMinute: number,
    private readonly perDay: number, // 0 = unlimited
    private readonly now: () => number = Date.now,
  ) {}

  private roll() {
    const t = this.now();
    const minute = Math.floor(t / 60_000);
    if (minute !== this.minuteWindow) {
      this.minuteWindow = minute;
      this.usedThisMinute = 0;
    }
    const day = new Date(t).toISOString().slice(0, 10);
    if (day !== this.day) {
      this.day = day;
      this.usedToday = 0;
    }
  }

  /** Reserve credits if the budget allows. Returns false when the caller must skip or wait. */
  tryTake(credits: number): boolean {
    this.roll();
    if (this.now() < this.blockedUntil) return false;
    if (this.usedThisMinute + credits > this.perMinute) return false;
    if (this.perDay > 0 && this.usedToday + credits > this.perDay) return false;
    this.usedThisMinute += credits;
    this.usedToday += credits;
    return true;
  }

  /** Ms until at least `credits` could be available (0 if now). Infinity if over the day cap. */
  waitMs(credits: number): number {
    this.roll();
    const t = this.now();
    if (this.perDay > 0 && this.usedToday + credits > this.perDay) return Infinity;
    if (t < this.blockedUntil) return this.blockedUntil - t;
    if (this.usedThisMinute + credits > this.perMinute) return 60_000 - (t % 60_000);
    return 0;
  }

  /** Account-level backoff: Twelve Data said the shared account is out of credits this minute. */
  blockUntilNextMinute() {
    const t = this.now();
    this.blockedUntil = Math.max(this.blockedUntil, t - (t % 60_000) + 60_000 + 1_000);
  }

  stats() {
    this.roll();
    return {
      usedThisMinute: this.usedThisMinute,
      perMinute: this.perMinute,
      usedToday: this.usedToday,
      perDay: this.perDay,
      blockedUntil: this.blockedUntil || null,
    };
  }
}

/**
 * REST polling interval that keeps price polling within the budget. Prices get about half the
 * per-minute share and 60% of the daily share; the rest is left for quotes and candles.
 */
export function pricePollIntervalMs(symbols: number, perMinute: number, perDay: number, minSeconds: number): number {
  if (symbols === 0) return Infinity;
  const byMinute = perMinute > 0 ? (60_000 * symbols) / Math.max(perMinute * 0.5, 1e-9) : Infinity;
  const byDay = perDay > 0 ? (86_400_000 * symbols) / (perDay * 0.6) : 0;
  return Math.max(minSeconds * 1000, byMinute, byDay);
}
