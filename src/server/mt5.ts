import "server-only";
import { randomBytes } from "node:crypto";
import {
  isConnected,
  roundOffset,
  serverToUtcMs,
  type BarTuple,
  type HistoryJob,
  type Mt5Deal,
  type Mt5Push,
  type Mt5Response,
  type Mt5State,
} from "@/lib/mt5";
import type { Kv } from "./kv";
import { sameSecret, sha256Hex } from "./owner";

export const K = {
  token: "isobar:mt5:token",
  state: "isobar:mt5:state",
  deals: "isobar:mt5:deals",
  job: "isobar:mt5:job",
  chunk: (id: string, n: number) => `isobar:mt5:hist:${id}:${n}`,
};
const STATE_TTL = 30 * 86400;
const DEALS_TTL = 400 * 86400;
const JOB_TTL = 6 * 3600;
const MAX_DEALS = 5000;
/** The EA gets a job again if it hasn't finished uploading within this long. */
const JOB_RETRY_MS = 15 * 60_000;

// The token hash rarely changes; remember it briefly so each heartbeat costs one fewer store command.
const g = globalThis as unknown as { __mt5Token?: { hash: string | null; at: number } };

export async function newBridgeToken(store: Kv): Promise<string> {
  const token = `isb_${randomBytes(24).toString("base64url")}`;
  await store.set(K.token, sha256Hex(token));
  g.__mt5Token = { hash: sha256Hex(token), at: Date.now() };
  return token;
}

export async function unlinkBridge(store: Kv) {
  await store.del(K.token, K.state, K.job);
  g.__mt5Token = { hash: null, at: Date.now() };
}

export async function bridgeTokenOk(store: Kv, given: string | null, cachedHash?: string | null): Promise<boolean> {
  if (!given) return false;
  let hash = cachedHash;
  if (hash === undefined) {
    const c = g.__mt5Token;
    hash = c && Date.now() - c.at < 60_000 ? c.hash : await store.get(K.token);
    g.__mt5Token = { hash, at: Date.now() };
  }
  return Boolean(hash) && sameSecret(sha256Hex(given), hash!);
}

/** Converts the EA's broker-time payload into Isobar's UTC state and deals. */
export function normalisePush(p: Mt5Push, now: number): { state: Mt5State; deals: Mt5Deal[] } {
  const off = p.offset;
  return {
    state: {
      at: now,
      ea: p.ea,
      every: p.every ?? 60,
      gold: p.gold,
      account: p.account,
      positions: p.positions.map((x) => ({ ...x, time: serverToUtcMs(x.time, off) })),
      terminal: p.terminal,
      offset: roundOffset(off),
    },
    deals: p.deals.map((d) => ({ ...d, time: serverToUtcMs(d.time, off) })),
  };
}

export function mergeDeals(existing: Mt5Deal[], incoming: Mt5Deal[]): Mt5Deal[] {
  const map = new Map(existing.map((d) => [d.ticket, d]));
  for (const d of incoming) map.set(d.ticket, d);
  return [...map.values()].sort((a, b) => a.time - b.time || a.ticket - b.ticket).slice(-MAX_DEALS);
}

const parse = <T>(raw: string | null): T | null => {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
};

/** Handles one heartbeat from the EA. Returns a history job for it to run, if one is waiting. */
export async function acceptPush(store: Kv, p: Mt5Push, now: number) {
  const { state, deals } = normalisePush(p, now);
  const [jobRaw, dealsRaw] = await store.mget(deals.length ? [K.job, K.deals] : [K.job]);
  await store.set(K.state, JSON.stringify(state), STATE_TTL);
  if (deals.length) {
    const merged = mergeDeals(parse<Mt5Deal[]>(dealsRaw ?? null) ?? [], deals);
    await store.set(K.deals, JSON.stringify(merged), DEALS_TTL);
  }
  const job = parse<HistoryJob>(jobRaw);
  if (job && job.total === undefined && (!job.sentAt || now - job.sentAt > JOB_RETRY_MS)) {
    await store.set(K.job, JSON.stringify({ ...job, sentAt: now }), JOB_TTL);
    return { id: job.id, tf: job.tf, bars: job.bars };
  }
  return null;
}

export async function readBridge(store: Kv, withDeals: boolean, now: number): Promise<Mt5Response> {
  const [tokenHash, stateRaw, dealsRaw] = await store.mget(
    withDeals ? [K.token, K.state, K.deals] : [K.token, K.state],
  );
  const state = parse<Mt5State>(stateRaw);
  return {
    linked: Boolean(tokenHash),
    connected: Boolean(tokenHash) && isConnected(state, now),
    state,
    ...(withDeals ? { deals: parse<Mt5Deal[]>(dealsRaw ?? null) ?? [] } : {}),
  };
}

export async function startJob(store: Kv, tf: HistoryJob["tf"], bars: number, now: number): Promise<HistoryJob> {
  const old = parse<HistoryJob>(await store.get(K.job));
  if (old?.total) await store.del(...Array.from({ length: old.total }, (_, i) => K.chunk(old.id, i)));
  const job: HistoryJob = { id: randomBytes(6).toString("hex"), tf, bars, requestedAt: now };
  await store.set(K.job, JSON.stringify(job), JOB_TTL);
  return job;
}

export const readJob = async (store: Kv) => parse<HistoryJob>(await store.get(K.job));

/** Stores one chunk from the EA and counts it on the job. */
export async function acceptChunk(
  store: Kv,
  c: { id: string; seq: number; total: number; symbol: string; offset: number; bars: number[][]; error?: string },
): Promise<"ok" | "unknown"> {
  const job = await readJob(store);
  if (!job || job.id !== c.id) return "unknown";
  const bars: BarTuple[] = c.bars
    .filter((b) => b.length >= 5 && b.slice(0, 5).every(Number.isFinite))
    .map((b) => [serverToUtcMs(b[0], c.offset) / 1000, b[1], b[2], b[3], b[4]]);
  if (c.total > 0) await store.set(K.chunk(c.id, c.seq), JSON.stringify(bars), JOB_TTL);
  // Chunks arrive one at a time from a single EA, so a read-modify-write of the job is safe here.
  await store.set(
    K.job,
    JSON.stringify({
      ...job,
      symbol: c.symbol,
      total: c.total,
      received: Math.max(job.received ?? 0, c.seq + 1),
      ...(c.error ? { error: c.error } : {}),
    } satisfies HistoryJob),
    JOB_TTL,
  );
  return "ok";
}

export async function readChunk(store: Kv, id: string, n: number): Promise<BarTuple[] | null> {
  return parse<BarTuple[]>(await store.get(K.chunk(id, n)));
}

export async function clearJob(store: Kv) {
  const job = await readJob(store);
  const keys = job?.total ? Array.from({ length: job.total }, (_, i) => K.chunk(job.id, i)) : [];
  await store.del(K.job, ...keys);
}
