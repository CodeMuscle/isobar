import { z } from "zod";
import { deskSchema, type Desk } from "./desk";

/** The browser stores that follow you between devices. The bot's running state and passphrases stay put. */
export const SYNCED_KEYS = [
  "isobar.desk.v1",
  "isobar.settings.v1",
  "isobar.guard.v1",
  "isobar.guard-state.v1",
  "isobar.rulebook.v1",
  "isobar.alerts.v1",
  "isobar.exec.v1",
  "isobar.signals.v1",
  "isobar.key-levels.v1",
  "isobar.zone-log.v1",
  "isobar.dxy.v1",
  "isobar.vol-filters.v1",
  "isobar.gold-charts.v1",
  "isobar.mt5.v1",
] as const;
export const DESK_KEY = "isobar.desk.v1";
const KEEP_MS = 400 * 864e5;
const MAX_TOMBS = 2000;

export const snapshotSchema = z.object({
  v: z.literal(1),
  stores: z.record(z.string(), z.object({ at: z.number(), value: z.unknown() })),
  /** Ids of trades deleted on some device, so a merge doesn't bring them back. */
  tombs: z.array(z.string()),
});
export type Snapshot = z.infer<typeof snapshotSchema>;

const parseDesk = (v: unknown): Desk => {
  const p = deskSchema.safeParse(v);
  return p.success ? p.data : { open: [], closed: [] };
};

/** Union of two paper accounts by trade id. Closed beats open; deleted ids stay deleted. */
export function mergeDesk(a: unknown, b: unknown, tombs: Set<string>, preferB: boolean, now: number): Desk {
  const [first, second] = preferB ? [parseDesk(a), parseDesk(b)] : [parseDesk(b), parseDesk(a)];
  const closed = new Map<string, Desk["closed"][number]>();
  for (const c of [...first.closed, ...second.closed]) closed.set(c.id, c);
  const open = new Map<string, Desk["open"][number]>();
  // The second copy wins, unless the first holds a newer hand edit (a stop moved on the chart, say).
  for (const p of [...first.open, ...second.open]) {
    const had = open.get(p.id);
    if (had && (had.editedAt ?? 0) > (p.editedAt ?? 0)) continue;
    open.set(p.id, p);
  }
  return {
    open: [...open.values()]
      .filter((p) => !closed.has(p.id) && !tombs.has(p.id))
      .sort((x, y) => x.openedAt - y.openedAt),
    closed: [...closed.values()]
      .filter((c) => !tombs.has(c.id) && c.closedAt > now - KEEP_MS)
      .sort((x, y) => x.closedAt - y.closedAt),
  };
}

/** Trade ids that left the account for good (not just moved from open to closed, nor aged out). */
export function removedTradeIds(prev: unknown, next: unknown, now: number): string[] {
  const a = parseDesk(prev);
  const b = parseDesk(next);
  const kept = new Set([...b.open, ...b.closed].map((t) => t.id));
  return [
    ...a.open.filter((p) => !kept.has(p.id)).map((p) => p.id),
    ...a.closed.filter((c) => !kept.has(c.id) && c.closedAt > now - KEEP_MS + 864e5).map((c) => c.id),
  ];
}

export const capTombs = (t: Iterable<string>) => [...new Set(t)].slice(-MAX_TOMBS);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export interface MergeResult {
  merged: Snapshot;
  /** Values to write into this browser. */
  apply: Record<string, unknown>;
  /** True when this browser holds something the server copy lacks. */
  needPush: boolean;
}

/**
 * Last writer wins per store, by the time it was changed; the server copy wins ties.
 * The paper account is merged trade by trade instead, so trades from two devices both survive.
 */
export function mergeSnapshots(local: Snapshot, remote: Snapshot | null, now: number): MergeResult {
  if (!remote) return { merged: local, apply: {}, needPush: true };
  const tombs = new Set([...remote.tombs, ...local.tombs]);
  const merged: Snapshot = { v: 1, stores: {}, tombs: capTombs(tombs) };
  const apply: Record<string, unknown> = {};
  let needPush = local.tombs.some((t) => !remote.tombs.includes(t));
  const keys = new Set([...Object.keys(local.stores), ...Object.keys(remote.stores)]);
  for (const k of keys) {
    const L = local.stores[k];
    const R = remote.stores[k];
    if (k === DESK_KEY) {
      const value = mergeDesk(L?.value, R?.value, tombs, !L || (R ? R.at >= L.at : false), now);
      merged.stores[k] = { at: Math.max(L?.at ?? 0, R?.at ?? 0), value };
      if (!L || !same(value, L.value)) apply[k] = value;
      if (!R || !same(value, R.value)) needPush = true;
    } else if (!R) {
      merged.stores[k] = L!;
      needPush = true;
    } else if (!L || R.at >= L.at) {
      merged.stores[k] = R;
      if (!L || !same(R.value, L.value)) apply[k] = R.value;
    } else {
      merged.stores[k] = L;
      needPush = true;
    }
  }
  return { merged, apply, needPush };
}

// ---------- encryption (browser and Node both have WebCrypto) ----------

const SALT = new TextEncoder().encode("isobar-sync-v1");
const ITERATIONS = 600_000;

/** An AES-GCM key from the owner passphrase. The server stores only what this key seals. */
export async function deriveSyncKey(passphrase: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: SALT, iterations: ITERATIONS, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

const pipe = async (data: BufferSource, stream: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** gzip, then AES-GCM with a fresh IV: "v1." + base64(iv ‖ ciphertext). */
export async function seal(key: CryptoKey, snap: Snapshot): Promise<string> {
  const zipped = await pipe(new TextEncoder().encode(JSON.stringify(snap)), new CompressionStream("gzip"));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, zipped));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return `v1.${toB64(out)}`;
}

export class SyncDecryptError extends Error {}

export async function unseal(key: CryptoKey, sealed: string): Promise<Snapshot> {
  if (!sealed.startsWith("v1.")) throw new SyncDecryptError("Unknown sync format");
  const bytes = fromB64(sealed.slice(3));
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
  } catch {
    throw new SyncDecryptError("This passphrase can't open the synced data");
  }
  const json = new TextDecoder().decode(await pipe(plain, new DecompressionStream("gzip")));
  const p = snapshotSchema.safeParse(JSON.parse(json));
  if (!p.success) throw new SyncDecryptError("The synced data is damaged");
  return p.data;
}
