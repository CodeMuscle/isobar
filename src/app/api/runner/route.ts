import { connection } from "next/server";
import { runnerConfigSchema } from "@/lib/server-runner";
import { env } from "@/server/env";
import { kv, KvError, storeMissing } from "@/server/kv";
import { requireOwner } from "@/server/owner";
import { loadState, resetState, saveConfig } from "@/server/runner";

const MAX_BYTES = 1_500_000;
const storeDown = (e: unknown) =>
  Response.json({ error: e instanceof KvError ? e.message : "Store error" }, { status: 502 });

/** The always-on runner's state for the owner's browser: its trades, signals, log and alerts. */
export async function GET(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  const store = kv();
  if (!store) return storeMissing();
  try {
    const { state } = await loadState(store);
    return Response.json(
      {
        tickSecretSet: Boolean(env().RUNNER_TICK_SECRET),
        on: state.config?.on ?? false,
        pushedAt: state.config?.pushedAt ?? null,
        lastTick: state.lastTick,
        ticks: state.ticks,
        held: state.lastBlock,
        lock: state.lock,
        lockClearedAt: state.lockClearedAt,
        own: state.own,
        signals: state.signals.slice(0, 300),
        log: state.log.slice(0, 100),
        alerts: state.alerts.slice(0, 100),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return storeDown(e);
  }
}

/** The browser's runner settings and a compact copy of its account, for the next tick. */
export async function PUT(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  if (!kv()) return storeMissing();
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES)
    return Response.json({ error: "Too much data" }, { status: 413 });
  const parsed = runnerConfigSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bad runner settings" }, { status: 400 });
  try {
    const s = await saveConfig(parsed.data);
    return Response.json({ ok: true, on: s.config?.on ?? false, lock: s.lock });
  } catch (e) {
    return storeDown(e);
  }
}

/** Clears the server runner's trades, lock, signals, log and alerts (Keys & config, "Start fresh"). */
export async function DELETE(request: Request) {
  await connection();
  const denied = requireOwner(request);
  if (denied) return denied;
  if (!kv()) return storeMissing();
  try {
    await resetState();
    return Response.json({ ok: true });
  } catch (e) {
    return storeDown(e);
  }
}
