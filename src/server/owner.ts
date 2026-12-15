import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "./env";
import { logger } from "./log";

const log = logger("owner");

const FAIL_WINDOW_MS = 10 * 60_000;
const MAX_FAILS = 10;

const g = globalThis as unknown as { __ownerFails?: number[] };
const fails: number[] = (g.__ownerFails ??= []);

/** The owner passphrase (ISOBAR_PASSPHRASE, or the older ALERT_PASSPHRASE). */
export function ownerPassphrase(): string | undefined {
  const cfg = env();
  return cfg.ISOBAR_PASSPHRASE ?? cfg.ALERT_PASSPHRASE;
}

/** True while too many wrong passphrases have been tried recently (on this server instance). */
export function passphraseLocked(now = Date.now()): boolean {
  while (fails.length && now - fails[0] >= FAIL_WINDOW_MS) fails.shift();
  return fails.length >= MAX_FAILS;
}

/** Constant-time check; wrong ones count towards the lockout. */
export function passphraseOk(given: string | null): boolean {
  const want = ownerPassphrase();
  if (!want) return false;
  const ok = sameSecret(given ?? "", want);
  if (!ok) {
    fails.push(Date.now());
    log.warn("wrong passphrase");
  }
  return ok;
}

export const passphraseHeader = (request: Request) =>
  request.headers.get("x-isobar-passphrase") ?? request.headers.get("x-alert-passphrase");

/** Null when the request carries the owner passphrase; otherwise the response to send. */
export function requireOwner(request: Request): Response | null {
  if (!ownerPassphrase()) return Response.json({ error: "Set ISOBAR_PASSPHRASE on the server first" }, { status: 503 });
  if (passphraseLocked())
    return Response.json({ error: "Too many wrong passphrases; try again in 10 minutes" }, { status: 429 });
  if (!passphraseOk(passphraseHeader(request))) return Response.json({ error: "Wrong passphrase" }, { status: 401 });
  return null;
}

/** For tests. */
export function resetOwnerLockout() {
  fails.length = 0;
}

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Constant-time comparison that does not leak the length either. */
export const sameSecret = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");
