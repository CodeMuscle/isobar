import { describe, expect, it } from "vitest";
import type { ClosedTrade, Position } from "@/lib/desk";
import { deriveSyncKey, mergeSnapshots, removedTradeIds, seal, unseal, type Snapshot } from "@/lib/sync";
import { MemoryKv } from "@/server/kv";

const NOW = Date.UTC(2026, 11, 15, 8);
const pos = (id: string, openedAt = NOW - 1000): Position => ({
  id,
  symbol: "XAUUSD",
  side: 1,
  lots: 0.1,
  entry: 4000,
  stop: null,
  target: null,
  openedAt,
});
const closed = (id: string, closedAt = NOW - 500, note?: string): ClosedTrade => ({
  ...pos(id),
  exit: 4010,
  pnl: 100,
  closedAt,
  ...(note ? { note } : {}),
});
const snap = (stores: Snapshot["stores"], tombs: string[] = []): Snapshot => ({ v: 1, stores, tombs });

describe("sync merge", () => {
  it("takes the newer value per store and keeps the server copy on ties", () => {
    const local = snap({
      "isobar.settings.v1": { at: 200, value: { a: "local" } },
      "isobar.guard.v1": { at: 100, value: { g: "local" } },
      "isobar.dxy.v1": { at: 5, value: { alertPct: 1 } },
    });
    const remote = snap({
      "isobar.settings.v1": { at: 100, value: { a: "remote" } },
      "isobar.guard.v1": { at: 100, value: { g: "remote" } },
    });
    const r = mergeSnapshots(local, remote, NOW);
    expect(r.merged.stores["isobar.settings.v1"].value).toEqual({ a: "local" });
    expect(r.apply["isobar.guard.v1"]).toEqual({ g: "remote" });
    expect(r.apply["isobar.settings.v1"]).toBeUndefined();
    expect(r.needPush).toBe(true);
  });

  it("needs no push when the server copy already has everything", () => {
    const s = snap({ "isobar.settings.v1": { at: 1, value: { a: 1 } } });
    const r = mergeSnapshots(s, structuredClone(s), NOW);
    expect(r.needPush).toBe(false);
    expect(r.apply).toEqual({});
  });

  it("merges paper accounts trade by trade", () => {
    const local = snap({ "isobar.desk.v1": { at: 300, value: { open: [pos("a"), pos("b")], closed: [closed("c")] } } });
    const remote = snap(
      { "isobar.desk.v1": { at: 200, value: { open: [pos("d")], closed: [closed("a"), closed("x")] } } },
      ["x"],
    );
    const r = mergeSnapshots(local, remote, NOW);
    const desk = r.merged.stores["isobar.desk.v1"].value as { open: Position[]; closed: ClosedTrade[] };
    expect(desk.open.map((p) => p.id).sort()).toEqual(["b", "d"]); // a closed elsewhere
    expect(desk.closed.map((c) => c.id).sort()).toEqual(["a", "c"]); // x was deleted
    expect(r.needPush).toBe(true);
    expect(r.apply["isobar.desk.v1"]).toEqual(desk);
  });

  it("lets the newer device win an edit to the same trade", () => {
    const local = snap({ "isobar.desk.v1": { at: 100, value: { open: [], closed: [closed("a", NOW - 500, "old")] } } });
    const remote = snap({
      "isobar.desk.v1": { at: 200, value: { open: [], closed: [closed("a", NOW - 500, "new")] } },
    });
    const desk = mergeSnapshots(local, remote, NOW).merged.stores["isobar.desk.v1"].value as { closed: ClosedTrade[] };
    expect(desk.closed[0].note).toBe("new");
  });

  it("records deleted trades but not ones that closed or aged out", () => {
    const prev = { open: [pos("a"), pos("b")], closed: [closed("c"), closed("old", NOW - 500 * 864e5)] };
    const next = { open: [pos("b")], closed: [closed("a")] };
    expect(removedTradeIds(prev, next, NOW)).toEqual(["c"]);
  });
});

describe("sync encryption", () => {
  it("round-trips and refuses another passphrase", async () => {
    const s = snap({ "isobar.settings.v1": { at: 1, value: { hello: "world", n: [1, 2, 3] } } }, ["t"]);
    const sealed = await seal(await deriveSyncKey("right horse battery"), s);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("hello");
    expect(await unseal(await deriveSyncKey("right horse battery"), sealed)).toEqual(s);
    await expect(unseal(await deriveSyncKey("wrong"), sealed)).rejects.toThrow(/can't open/);
  });
});

describe("memory store", () => {
  it("writes only when the version matches", async () => {
    const kv = new MemoryKv();
    const a = await kv.casWrite("v", "d", 0, "one", 60, 1000);
    expect(a).toEqual({ ok: true, version: 1000 });
    expect(await kv.casWrite("v", "d", 0, "two", 60, 2000)).toEqual({ ok: false, version: 1000 });
    expect(await kv.casWrite("v", "d", 1000, "two", 60, 500)).toEqual({ ok: true, version: 1001 });
    expect(await kv.mget(["v", "d"])).toEqual(["1001", "two"]);
  });
});
