"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Chip, Note, Page, PageHeader, Panel, TableWrap, td, th } from "@/components/shell/page";
import { ownerFetch, useOwnerKey } from "@/hooks/use-owner";
import { startFresh } from "@/hooks/use-start-fresh";
import { RunnerWhere } from "./server-runner-status";
import { OwnerPanel, type Health } from "./settings";

type Keys = Record<string, boolean>;
type Row = { name: string; where: string; what: string; need: "required" | "optional"; set: boolean | null };

/**
 * Every key, secret and variable Isobar reads, in one place: where each one is set and whether the server has
 * it. Only true or false comes back from the server, never a value.
 */
export function Config() {
  const [health, setHealth] = useState<(Health & { keys?: Keys; passphraseShort?: boolean }) | null>(null);
  const [err, setErr] = useState(false);
  const key = useOwnerKey();
  useEffect(() => {
    // Which keys are set is shown to the owner only: the passphrase goes with the request when this browser has it.
    (key ? ownerFetch("/api/health", {}, key) : fetch("/api/health", { cache: "no-store" }))
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setErr(true));
  }, [key]);
  const k = health?.keys;
  const has = (n: string) => (k ? Boolean(k[n]) : null);

  const server: Row[] = [
    {
      name: "Upstash Redis store",
      where: "Vercel → Storage (adds KV_REST_API_URL and KV_REST_API_TOKEN)",
      what: "Sync, the MT5 bridge and the always-on runner",
      need: "required",
      set: has("store"),
    },
    {
      name: "ISOBAR_PASSPHRASE",
      where: "Vercel → Environment Variables",
      what: "Your owner passphrase; also saved in each browser below",
      need: "required",
      set: has("ISOBAR_PASSPHRASE"),
    },
    {
      name: "RUNNER_TICK_SECRET",
      where: "Vercel → Environment Variables",
      what: "Lets the 5-minute GitHub job wake the always-on runner",
      need: "required",
      set: has("RUNNER_TICK_SECRET"),
    },
    {
      name: "TELEGRAM_BOT_TOKEN",
      where: "Vercel → Environment Variables",
      what: "Telegram alerts",
      need: "optional",
      set: has("TELEGRAM_BOT_TOKEN"),
    },
    {
      name: "TELEGRAM_CHAT_ID",
      where: "Vercel → Environment Variables",
      what: "Which Telegram chat the alerts go to",
      need: "optional",
      set: has("TELEGRAM_CHAT_ID"),
    },
    {
      name: "GROQ_API_KEY",
      where: "Vercel → Environment Variables",
      what: "AI market brief and agent (free)",
      need: "optional",
      set: has("GROQ_API_KEY"),
    },
    {
      name: "GEMINI_API_KEY",
      where: "Vercel → Environment Variables",
      what: "AI brief fallback (free tier)",
      need: "optional",
      set: has("GEMINI_API_KEY"),
    },
    {
      name: "ANTHROPIC_API_KEY",
      where: "Vercel → Environment Variables",
      what: "Claude for the AI brief (paid)",
      need: "optional",
      set: has("ANTHROPIC_API_KEY"),
    },
    {
      name: "FINNHUB_API_KEY",
      where: "Vercel → Environment Variables",
      what: "Market news",
      need: "optional",
      set: has("FINNHUB_API_KEY"),
    },
    {
      name: "TWELVEDATA_API_KEY",
      where: "Vercel → Environment Variables",
      what: "Optional price feed",
      need: "optional",
      set: has("TWELVEDATA_API_KEY"),
    },
    {
      name: "ALLTICK_TOKEN",
      where: "Vercel → Environment Variables",
      what: "Optional price feed",
      need: "optional",
      set: has("ALLTICK_TOKEN"),
    },
  ];
  const github: Row[] = [
    {
      name: "RUNNER_TICK_SECRET",
      where: "GitHub → Settings → Secrets and variables → Actions → Repository secrets",
      what: "The same string as in Vercel",
      need: "required",
      set: null,
    },
    {
      name: "ISOBAR_URL",
      where: "GitHub → Settings → Secrets and variables → Actions → Repository variables",
      what: "https://isobar-kappa.vercel.app",
      need: "required",
      set: null,
    },
  ];

  return (
    <Page>
      <PageHeader
        title="Keys & config"
        subtitle="Every key, secret and variable Isobar uses, and where each one goes"
      />
      {err && <p className="text-down m-0 text-[13px]">Can&apos;t reach the app server, so its setup is unknown.</p>}
      {health?.passphraseShort && (
        <p className="text-amber m-0 text-[13px]" data-testid="config-short-passphrase">
          Your ISOBAR_PASSPHRASE is shorter than 16 characters. Anyone can try guesses at this site, so use a long
          random one: set it in Vercel, redeploy, then enter it here again.
        </p>
      )}
      {health && !health.keys && (
        <p className="text-muted-foreground m-0 text-[13px]" data-testid="config-locked">
          Enter the owner passphrase below to see which keys are set. Only the owner sees that.
        </p>
      )}
      <div className="grid grid-cols-2 items-start gap-6 @max-[1100px]:grid-cols-1">
        <div className="grid gap-4">
          <KeyTable title="Server (Vercel)" rows={server} testId="config-server" />
          <KeyTable title="GitHub Actions" rows={github} testId="config-github" />
        </div>
        <div className="grid gap-4">
          <OwnerPanel health={health} saved={key} />
          <StartFresh />
          <Panel title="Always-on runner">
            <RunnerWhere />
            <Note>
              The GitHub job calls the runner every five minutes, Sunday to Friday UTC. Its two values can&apos;t be
              read from here; &ldquo;Last check by the server&rdquo; shows whether its calls arrive. The runner&apos;s
              strategies and on switch are on the <Link href="/strategy-report">Strategy report</Link>.
            </Note>
          </Panel>
        </div>
      </div>
      <Note>
        Values are never shown here and never leave the server: the app only reports whether each one is set. After
        changing anything in Vercel, redeploy so the app reads it. Sync, the MT5 bridge, price history and the AI
        provider choice stay on <Link href="/settings">Sync &amp; connections</Link>.
      </Note>
    </Page>
  );
}

function KeyTable({ title, rows, testId }: { title: string; rows: Row[]; testId: string }) {
  return (
    <Panel title={title}>
      <TableWrap>
        <table className="w-full min-w-[520px] border-collapse text-[13px]" data-testid={testId}>
          <thead>
            <tr>
              <th className={th}>Name</th>
              <th className={th}>Status</th>
              <th className={th}>Where it goes</th>
              <th className={th}>What it&apos;s for</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <td className={td}>
                  <code className="text-[12.5px]">{r.name}</code>
                </td>
                <td className={td}>
                  {r.set === null ? (
                    <Chip>{r.need === "required" ? "Needed" : "Optional"}</Chip>
                  ) : r.set ? (
                    <Chip tone="up">Set</Chip>
                  ) : r.need === "required" ? (
                    <Chip tone="amber">Not set</Chip>
                  ) : (
                    <Chip>Not set</Chip>
                  )}
                </td>
                <td className={`${td} text-muted-foreground`}>{r.where}</td>
                <td className={`${td} text-muted-foreground`}>{r.what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Panel>
  );
}

function StartFresh() {
  const [server, setServer] = useState(true);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setErr(null);
    const e = await startFresh(server);
    // On success the page reloads; an error leaves everything as it was.
    if (e) {
      setErr(e);
      setBusy(false);
      setSure(false);
    }
  };
  return (
    <Panel title="Start fresh">
      <p className="text-muted-foreground m-0 text-[13px]">
        Clears this device&apos;s paper trades, risk lock, signals and alerts, then reloads. Your settings, limits,
        rulebook, runner and bot choices, price history and passphrase stay.
      </p>
      <label className="mt-3 flex min-h-10 items-center gap-2 text-[13px]">
        <input type="checkbox" className="size-4" checked={server} onChange={(e) => setServer(e.target.checked)} />
        Also reset the server runner&apos;s trades and lock, and delete the synced copy
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        {sure ? (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => void go()}
              className="bg-down/15 text-down hover:bg-down/25 min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-40"
            >
              {busy ? "Clearing…" : "Yes, clear it"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setSure(false)}
              className="min-h-10 rounded-lg border px-4 text-sm"
            >
              Cancel
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setSure(true)} className="min-h-10 rounded-lg border px-4 text-sm">
            Clear this device&apos;s data
          </button>
        )}
      </div>
      {err && (
        <p role="alert" className="text-down m-0 mt-2 text-[13px]">
          {err}
        </p>
      )}
      <Note>
        Other devices keep their own copy: clear them too, or they keep their old trades. Sync turns off; turn it on
        again here to share the fresh start.
      </Note>
    </Panel>
  );
}
