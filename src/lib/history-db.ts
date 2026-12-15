import { fold } from "./candles";
import type { BridgeTf } from "./mt5";
import type { Candle } from "./types";

/**
 * Deep gold history kept in this browser (IndexedDB), from CSV imports or the MT5 bridge.
 * Bars are stored per timeframe in monthly blocks, so a year of minute bars is ~12 records.
 */

export type HistTf = BridgeTf;
export const HIST_TFS: HistTf[] = ["M1", "M5", "M15", "M30", "H1", "H4", "D1"];
export const HIST_SECONDS: Record<HistTf, number> = {
  M1: 60,
  M5: 300,
  M15: 900,
  M30: 1800,
  H1: 3600,
  H4: 14400,
  D1: 86400,
};
export const tfFromSeconds = (s: number | null): HistTf | null =>
  (HIST_TFS.find((t) => HIST_SECONDS[t] === s) as HistTf | undefined) ?? null;

export interface Coverage {
  tf: HistTf;
  count: number;
  first: number;
  last: number;
  updatedAt: number;
  source: string;
}

const DB = "isobar-history";
const BARS = "bars";
const META = "meta";

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(BARS);
      req.result.createObjectStore(META, { keyPath: "tf" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbp = null;
      reject(req.error ?? new Error("This browser can't store history (IndexedDB is off)"));
    };
  });
  return dbp;
}

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
const finished = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("Storage refused the write (the disk may be full)"));
  });

const monthKey = (tf: HistTf, sec: number) => `${tf}:${new Date(sec * 1000).toISOString().slice(0, 7)}`;
const range = (tf: HistTf) => IDBKeyRange.bound(`${tf}:`, `${tf}:￿`);

const listeners = new Set<() => void>();
export const onHistoryChange = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/** Adds bars (newer copies of the same time replace older ones). Returns how many were new. */
export async function saveBars(tf: HistTf, bars: Candle[], source: string): Promise<{ added: number }> {
  if (!bars.length) return { added: 0 };
  const groups = new Map<string, Candle[]>();
  for (const b of bars) {
    const k = monthKey(tf, b.time);
    const g = groups.get(k);
    if (g) g.push(b);
    else groups.set(k, [b]);
  }
  const d = await db();
  const tx = d.transaction([BARS, META], "readwrite");
  const store = tx.objectStore(BARS);
  let added = 0;
  for (const [k, incoming] of groups) {
    const old = ((await done(store.get(k))) as Candle[] | undefined) ?? [];
    const map = new Map(old.map((b) => [b.time, b]));
    for (const b of incoming) {
      if (!map.has(b.time)) added++;
      map.set(b.time, b);
    }
    store.put(
      [...map.values()].sort((a, b) => a.time - b.time),
      k,
    );
  }
  const meta = tx.objectStore(META);
  const prev = (await done(meta.get(tf))) as Coverage | undefined;
  meta.put({
    tf,
    count: (prev?.count ?? 0) + added,
    first: Math.min(prev?.first ?? Infinity, bars[0].time),
    last: Math.max(prev?.last ?? 0, bars[bars.length - 1].time),
    updatedAt: Date.now(),
    source: prev && prev.source !== source ? `${prev.source}, ${source}` : source,
  } satisfies Coverage);
  await finished(tx);
  listeners.forEach((l) => l());
  return { added };
}

export async function loadBars(tf: HistTf): Promise<Candle[]> {
  const d = await db();
  const blocks = (await done(d.transaction(BARS).objectStore(BARS).getAll(range(tf)))) as Candle[][];
  return blocks.flat();
}

export async function coverage(): Promise<Coverage[]> {
  const d = await db();
  const all = (await done(d.transaction(META).objectStore(META).getAll())) as Coverage[];
  return all.filter((c) => c.count > 0).sort((a, b) => HIST_SECONDS[a.tf] - HIST_SECONDS[b.tf]);
}

export async function clearBars(tf: HistTf) {
  const d = await db();
  const tx = d.transaction([BARS, META], "readwrite");
  tx.objectStore(BARS).delete(range(tf));
  tx.objectStore(META).delete(tf);
  await finished(tx);
  listeners.forEach((l) => l());
}

/**
 * Bars for a timeframe: stored ones if there are any, else built from the finest stored timeframe
 * that divides it (1H from M15, 4H from 1H, and so on).
 */
export async function barsFor(tf: HistTf, have: Coverage[]): Promise<{ bars: Candle[]; from: HistTf } | null> {
  if (have.some((c) => c.tf === tf)) return { bars: await loadBars(tf), from: tf };
  const target = HIST_SECONDS[tf];
  const src = have
    .filter((c) => HIST_SECONDS[c.tf] < target && target % HIST_SECONDS[c.tf] === 0)
    .sort((a, b) => a.first - b.first || HIST_SECONDS[b.tf] - HIST_SECONDS[a.tf])[0];
  if (!src) return null;
  return { bars: fold(await loadBars(src.tf), target), from: src.tf };
}
