/**
 * Serialises AllTick REST calls to the plan's pace (the free plan allows one request every
 * 10 seconds and 1,000 a day) and stops early when the provider says we went too fast.
 */
export class RateGate {
  private nextAt = 0;
  private day = "";
  private usedToday = 0;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly minGapMs: number,
    private readonly perDay: number, // 0 = unlimited
    private readonly maxWaitMs = 60_000,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** Wait for a slot, then run `fn`. Throws GateClosedError if the slot is too far away. */
  run<T>(fn: () => Promise<T>): Promise<T> {
    const go = async () => {
      const t = this.now();
      const day = new Date(t).toISOString().slice(0, 10);
      if (day !== this.day) {
        this.day = day;
        this.usedToday = 0;
      }
      if (this.perDay && this.usedToday >= this.perDay) {
        throw new GateClosedError("AllTick daily request budget used up", Date.parse(`${day}T00:00:00Z`) + 864e5 - t);
      }
      const wait = Math.max(0, this.nextAt - t);
      if (wait > this.maxWaitMs) throw new GateClosedError("AllTick request queue is full", wait);
      if (wait) await this.sleep(wait);
      this.nextAt = this.now() + this.minGapMs;
      this.usedToday++;
      return fn();
    };
    const p = this.tail.then(go, go);
    this.tail = p.catch(() => undefined);
    return p;
  }

  /** The provider rate-limited us: hold every call for `ms`. */
  backoff(ms: number) {
    this.nextAt = Math.max(this.nextAt, this.now() + ms);
  }

  stats() {
    return { usedToday: this.usedToday, perDay: this.perDay, minGapMs: this.minGapMs };
  }
}

export class GateClosedError extends Error {
  constructor(
    message: string,
    public readonly retryInMs: number,
  ) {
    super(message);
  }
}
