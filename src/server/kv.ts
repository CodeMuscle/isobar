import "server-only";
import { env } from "./env";
import { logger, redact } from "./log";

const log = logger("kv");

/**
 * The small key-value store behind cross-device sync and the MT5 bridge.
 * Upstash Redis over its REST API in production; a map in this process for tests and local trials.
 */
export interface Kv {
  readonly kind: "upstash" | "memory";
  get(key: string): Promise<string | null>;
  mget(keys: string[]): Promise<(string | null)[]>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(...keys: string[]): Promise<void>;
  /**
   * Writes `value` at dataKey and a new version at verKey, but only if verKey still holds `expected`
   * (0 when absent). Versions only grow: the new one is max(old + 1, nowMs).
   */
  casWrite(
    verKey: string,
    dataKey: string,
    expected: number,
    value: string,
    ttlSeconds: number,
    nowMs: number,
  ): Promise<{ ok: boolean; version: number }>;
}

export class KvError extends Error {}

const CAS_SCRIPT = `
local cur = tonumber(redis.call('GET', KEYS[1]) or '0') or 0
if cur ~= tonumber(ARGV[1]) then return {0, cur} end
local nxt = math.max(cur + 1, tonumber(ARGV[4]))
redis.call('SET', KEYS[1], nxt, 'EX', ARGV[3])
redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
return {1, nxt}`;

class UpstashKv implements Kv {
  readonly kind = "upstash";
  constructor(
    private readonly url: string,
    private readonly token: string,
  ) {}

  private async call<T>(command: (string | number)[]): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.url.replace(/\/+$/, ""), {
        method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(command.map(String)),
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
    } catch (e) {
      log.warn("store unreachable", { error: redact(String(e)).replaceAll(this.token, "***") });
      throw new KvError("The store is unreachable");
    }
    const body = (await res.json().catch(() => null)) as { result?: T; error?: string } | null;
    if (!res.ok || !body || body.error) {
      log.warn("store refused", { status: res.status, why: redact(body?.error ?? "").replaceAll(this.token, "***") });
      throw new KvError(res.status === 401 ? "The store refused the token" : "The store refused the request");
    }
    return body.result as T;
  }

  get(key: string) {
    return this.call<string | null>(["GET", key]);
  }
  mget(keys: string[]) {
    return keys.length ? this.call<(string | null)[]>(["MGET", ...keys]) : Promise.resolve([]);
  }
  async set(key: string, value: string, ttlSeconds?: number) {
    await this.call(ttlSeconds ? ["SET", key, value, "EX", ttlSeconds] : ["SET", key, value]);
  }
  async del(...keys: string[]) {
    if (keys.length) await this.call(["DEL", ...keys]);
  }
  async casWrite(verKey: string, dataKey: string, expected: number, value: string, ttl: number, nowMs: number) {
    const [ok, version] = await this.call<[number, number]>([
      "EVAL",
      CAS_SCRIPT,
      2,
      verKey,
      dataKey,
      expected,
      value,
      ttl,
      nowMs,
    ]);
    return { ok: ok === 1, version: Number(version) };
  }
}

export class MemoryKv implements Kv {
  readonly kind = "memory";
  private readonly map = new Map<string, { value: string; until: number }>();

  private read(key: string) {
    const hit = this.map.get(key);
    if (hit && hit.until <= Date.now()) this.map.delete(key);
    return hit && hit.until > Date.now() ? hit.value : null;
  }
  async get(key: string) {
    return this.read(key);
  }
  async mget(keys: string[]) {
    return keys.map((k) => this.read(k));
  }
  async set(key: string, value: string, ttlSeconds?: number) {
    this.map.set(key, { value, until: ttlSeconds ? Date.now() + ttlSeconds * 1000 : Infinity });
  }
  async del(...keys: string[]) {
    keys.forEach((k) => this.map.delete(k));
  }
  async casWrite(verKey: string, dataKey: string, expected: number, value: string, ttl: number, nowMs: number) {
    const cur = Number(this.read(verKey) ?? 0) || 0;
    if (cur !== expected) return { ok: false, version: cur };
    const version = Math.max(cur + 1, nowMs);
    await this.set(verKey, String(version), ttl);
    await this.set(dataKey, value, ttl);
    return { ok: true, version };
  }
}

const g = globalThis as unknown as { __kv?: Kv | null };

/** The configured store, or null when none is set up. */
export function kv(): Kv | null {
  if (g.__kv !== undefined) return g.__kv;
  const cfg = env();
  const url = cfg.KV_REST_API_URL ?? cfg.UPSTASH_REDIS_REST_URL;
  const token = cfg.KV_REST_API_TOKEN ?? cfg.UPSTASH_REDIS_REST_TOKEN;
  if (cfg.KV_DRIVER === "memory") g.__kv = new MemoryKv();
  else if (url && token) g.__kv = new UpstashKv(url, token);
  else g.__kv = null;
  return g.__kv;
}

export function kvStatus() {
  const store = kv();
  return { configured: Boolean(store), kind: store?.kind ?? null };
}

/** For tests. */
export function setKvForTests(store: Kv | null | undefined) {
  g.__kv = store;
}

export const storeMissing = () =>
  Response.json(
    { error: "No store is set up on the server. Add Upstash Redis (free) from the Vercel Marketplace." },
    { status: 503 },
  );
