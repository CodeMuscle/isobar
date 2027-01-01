import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "./env";
import { logger } from "./log";

const log = logger("owner");

const FAIL_WINDOW_MS = 10 * 60_000;
/** Wrong passphrases one visitor may send per window. */
const MAX_FAILS = 10;
/** Wrong passphrases from everyone together per window: bounds guessing spread over many addresses. */
const MAX_FAILS_ALL = 100;
const MAX_CLIENTS = 2000;

const g = globalThis as unknown as { __ownerFailsBy?: Map<string, number[]>; __ownerFailsAll?: number[] };
const byClient: Map<string, number[]> = (g.__ownerFailsBy ??= new Map());
const all: number[] = (g.__ownerFailsAll ??= []);

/**
 * Who sent the request, for counting wrong passphrases: the client address Vercel puts first in x-forwarded-for
 * (it replaces whatever the client sent). Elsewhere the header can be forged, and only the overall cap holds.
 */
export const clientOf = (request?: Request) =>
  request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request?.headers.get("x-real-ip") || "unknown";

const prune = (list: number[], now: number) => {
  while (list.length && now - list[0] >= FAIL_WINDOW_MS) list.shift();
};

/** The owner passphrase (ISOBAR_PASSPHRASE, or the older ALERT_PASSPHRASE). */
export function ownerPassphrase(): string | undefined {
  const cfg = env();
  return cfg.ISOBAR_PASSPHRASE ?? cfg.ALERT_PASSPHRASE;
}

/**
 * True while this visitor has sent too many wrong passphrases recently, or everyone together has (on this server
 * instance). One visitor's wrong guesses don't lock the owner out elsewhere.
 */
export function passphraseLocked(now = Date.now(), client = "unknown"): boolean {
  prune(all, now);
  const mine = byClient.get(client);
  if (mine) {
    prune(mine, now);
    if (!mine.length) byClient.delete(client);
  }
  return (mine?.length ?? 0) >= MAX_FAILS || all.length >= MAX_FAILS_ALL;
}

/** Constant-time check; wrong ones count towards the lockout. */
export function passphraseOk(given: string | null, client = "unknown", now = Date.now()): boolean {
  const want = ownerPassphrase();
  if (!want) return false;
  const ok = sameSecret(given ?? "", want);
  if (!ok) {
    all.push(now);
    if (!byClient.has(client) && byClient.size >= MAX_CLIENTS)
      for (const [c, list] of byClient) {
        prune(list, now);
        if (!list.length) byClient.delete(c);
      }
    byClient.set(client, [...(byClient.get(client) ?? []), now]);
    log.warn("wrong passphrase");
  }
  return ok;
}

export const passphraseHeader = (request: Request) =>
  request.headers.get("x-isobar-passphrase") ?? request.headers.get("x-alert-passphrase");

/** Null when the request carries the owner passphrase; otherwise the response to send. */
export function requireOwner(request: Request): Response | null {
  if (!ownerPassphrase()) return Response.json({ error: "Set ISOBAR_PASSPHRASE on the server first" }, { status: 503 });
  const client = clientOf(request);
  if (passphraseLocked(Date.now(), client))
    return Response.json({ error: "Too many wrong passphrases; try again in 10 minutes" }, { status: 429 });
  if (!passphraseOk(passphraseHeader(request), client))
    return Response.json({ error: "Wrong passphrase" }, { status: 401 });
  return null;
}

/** For tests. */
export function resetOwnerLockout() {
  all.length = 0;
  byClient.clear();
}

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Constant-time comparison that does not leak the length either. */
export const sameSecret = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");
