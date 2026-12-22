"use client";

import { useState } from "react";
import Link from "next/link";
import { Seg } from "@/components/shell/page";
import { useNow } from "@/hooks/use-now";
import { useOwnerKey } from "@/hooks/use-owner";
import { runnerStore } from "@/hooks/use-runner";
import { pullServer, pushConfig, serverRunnerStore } from "@/hooks/use-server-runner";
import { formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

const ago = (now: number, t: number | null) => {
  if (!t || !now) return "never";
  const m = Math.max(0, Math.round((now - t) / 60_000));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${formatIstTime(t)} IST`;
};

/** Where the runner trades, and how the always-on one is doing. */
export function RunnerWhere() {
  const [runner, setRunner] = runnerStore.use();
  const [st] = serverRunnerStore.use();
  const key = useOwnerKey();
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const server = runner.where === "server";
  // A scheduler that has gone quiet for over 20 minutes while the market trades is worth saying.
  const quiet = server && st.lastTick !== null && now - st.lastTick > 20 * 60_000;

  const choose = async (where: "browser" | "server") => {
    if (where === runner.where || (where === "browser" && !runner.where)) return;
    setBusy(true);
    setRunner((r) => ({ ...r, where }));
    // Hand over: the server stops opening trades when the browser takes back, and the other way round.
    await pushConfig(undefined, where === "server" ? runner.on : false);
    if (where === "server") await pullServer();
    setBusy(false);
  };

  return (
    <div className="grid gap-2 text-[13px]">
      <div className="flex flex-wrap items-center gap-3">
        <span>Runs in</span>
        <Seg
          label="Where the runner trades"
          value={server ? "server" : "browser"}
          options={[
            { id: "browser", label: "This browser" },
            { id: "server", label: "Server, always on" },
          ]}
          onChange={(v) => void choose(v)}
        />
      </div>
      {server ? (
        <div className="grid gap-1.5 rounded-lg border p-3" aria-live="polite">
          {!key ? (
            <p className="text-amber m-0">
              Enter the owner passphrase on <Link href="/settings">Sync &amp; connections</Link> so this browser can
              talk to the server runner.
            </p>
          ) : st.error ? (
            <p className="text-down m-0">Server runner: {st.error}</p>
          ) : st.tickSecretSet === false ? (
            <p className="text-amber m-0">
              The server has no RUNNER_TICK_SECRET yet, so nothing calls the runner. See the README, “Always-on runner”.
            </p>
          ) : null}
          <p className="text-soft-foreground m-0">
            Last check by the server: <span className={cn("num", quiet && "text-amber")}>{ago(now, st.lastTick)}</span>
            {st.ticks ? (
              <span className="text-muted-foreground">
                {" "}
                · {st.ticks} {st.ticks === 1 ? "check" : "checks"} so far
              </span>
            ) : null}
          </p>
          <p className="text-soft-foreground m-0">
            Settings sent: <span className="num">{ago(now, st.lastPush)}</span> · Trades fetched:{" "}
            <span className="num">{ago(now, st.lastFetch)}</span>
          </p>
          {st.held ? <p className="text-amber m-0">Holding back new entries: {st.held}</p> : null}
          {quiet ? (
            <p className="text-amber m-0">
              No check for over 20 minutes. The scheduler may be late or off; outside market hours this is normal.
            </p>
          ) : null}
          <button
            type="button"
            className="min-h-10 justify-self-start rounded-lg border px-4 text-sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await pushConfig();
              await pullServer();
              setBusy(false);
            }}
          >
            {busy ? "Checking…" : "Send settings and fetch trades now"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
