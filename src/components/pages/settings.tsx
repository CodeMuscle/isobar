"use client";

import { useEffect, useState } from "react";
import {
  Chip,
  Field,
  inputCls,
  Note,
  Page,
  PageHeader,
  Panel,
  TableWrap,
  td,
  th,
  Toggle,
} from "@/components/shell/page";
import { importMt5Trades, mt5Prefs, refreshMt5, useMt5 } from "@/hooks/use-mt5";
import { errorOf, ownerFetch, useOwnerKey, writeOwnerKey } from "@/hooks/use-owner";
import {
  deleteServerCopy,
  disableSync,
  enableSync,
  replaceServerCopy,
  syncNow,
  syncStateStore,
} from "@/hooks/use-sync";
import { BAR_TIMEZONES, BarParser, type BarTz } from "@/lib/bars-csv";
import { formatNumber } from "@/lib/format";
import {
  clearBars,
  coverage,
  HIST_TFS,
  onHistoryChange,
  saveBars,
  tfFromSeconds,
  type Coverage,
  type HistTf,
} from "@/lib/history-db";
import { ThemeSwitch } from "@/components/shell/theme-switch";
import { AI_PROVIDER_LABEL, type AiProvider } from "@/lib/ai-brief";
import type { HistoryJob } from "@/lib/mt5";
import type { Candle } from "@/lib/types";
import { formatIstDate, formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

const btn = "min-h-10 rounded-lg border px-4 text-sm disabled:opacity-40";
const primary = "bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-40";
const when = (ms: number) => `${formatIstDay(ms)}, ${formatIstTime(ms)} IST`;

export interface Health {
  passphraseSet: boolean;
  store: { configured: boolean; kind: string | null };
  ai: { provider: AiProvider | null; model: string | null; providers?: AiProvider[] };
  /** Owner only. */
  telegram?: { configured: boolean };
}

type Msg = { tone: "up" | "down" | "muted"; text: string } | null;
function Message({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <p
      role={msg.tone === "down" ? "alert" : "status"}
      className={cn(
        "m-0 text-[13px]",
        msg.tone === "up" && "text-up",
        msg.tone === "down" && "text-down",
        msg.tone === "muted" && "text-muted-foreground",
      )}
    >
      {msg.text}
    </p>
  );
}

export function Settings() {
  const [health, setHealth] = useState<Health | null>(null);
  const [healthErr, setHealthErr] = useState(false);
  useEffect(() => {
    fetch("/api/health", { cache: "no-store" })
      .then((r) => r.json())
      .then((h: Health) => setHealth(h))
      .catch(() => setHealthErr(true));
  }, []);
  const key = useOwnerKey();

  return (
    <Page>
      <PageHeader title="Sync & connections" subtitle="Passphrase, devices, MT5, price history and the AI brief" />
      {healthErr && <Message msg={{ tone: "down", text: "Can't reach the app server, so its setup is unknown." }} />}
      <div className="grid grid-cols-2 items-start gap-6 @max-[1100px]:grid-cols-1">
        <div className="grid gap-4">
          <OwnerPanel health={health} saved={key} />
          <SyncPanel health={health} saved={key} />
          <AiPanel health={health} />
          <Panel title="Appearance">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-muted-foreground m-0 text-[13px]">
                System follows your device&apos;s light or dark setting. Kept on this device only.
              </p>
              <ThemeSwitch />
            </div>
          </Panel>
        </div>
        <div className="grid gap-4">
          <Mt5Panel health={health} saved={key} />
          <HistoryPanel health={health} saved={key} />
        </div>
      </div>
    </Page>
  );
}

// ---------- passphrase ----------

export function OwnerPanel({ health, saved }: { health: Health | null; saved: string }) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const check = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setBusy(true);
    try {
      const res = await ownerFetch("/api/owner", {}, draft);
      if (res.ok) {
        writeOwnerKey(draft);
        setDraft("");
        setMsg({ tone: "up", text: "Passphrase checked and saved in this browser." });
      } else setMsg({ tone: "down", text: await errorOf(res) });
    } catch {
      setMsg({ tone: "down", text: "Can't reach the app server" });
    }
    setBusy(false);
  };
  return (
    <Panel
      title="Owner passphrase"
      right={
        health &&
        (health.passphraseSet ? <Chip tone="up">Set on server</Chip> : <Chip tone="amber">Not set on server</Chip>)
      }
    >
      <p className="text-muted-foreground m-0 text-[13px]">
        One passphrase proves this browser is yours. Telegram alerts, sync and the MT5 bridge all ask for it. It is the
        ISOBAR_PASSPHRASE in the server&apos;s environment, and it also locks your synced data.
      </p>
      <div className="mt-3 grid gap-3">
        {saved ? (
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <Chip tone="up">Saved in this browser</Chip>
            <button
              type="button"
              className="text-muted-foreground min-h-9 text-xs hover:underline"
              onClick={() => {
                writeOwnerKey("");
                setMsg({ tone: "muted", text: "Forgotten in this browser." });
              }}
            >
              Forget it here
            </button>
          </div>
        ) : (
          <form className="grid gap-2" onSubmit={check}>
            <Field label="Passphrase" hint="Kept in this browser only. Ten wrong tries lock it for 10 minutes.">
              <input
                type="password"
                autoComplete="current-password"
                className={inputCls}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
            </Field>
            <button type="submit" className={primary} disabled={!draft || busy || health?.passphraseSet === false}>
              {busy ? "Checking…" : "Check and save"}
            </button>
          </form>
        )}
        {health && !health.passphraseSet && (
          <Note>
            Add ISOBAR_PASSPHRASE (a long phrase only you know) in Vercel → Settings → Environment Variables, then
            redeploy.
          </Note>
        )}
        <Message msg={msg} />
      </div>
    </Panel>
  );
}

function StoreMissing() {
  return (
    <Note>
      The server has no store yet. In Vercel, open Storage → Create → Upstash for Redis (the free plan is enough),
      connect it to this project and redeploy. Vercel adds KV_REST_API_URL and KV_REST_API_TOKEN for you.
    </Note>
  );
}

// ---------- sync ----------

function SyncPanel({ health, saved }: { health: Health | null; saved: string }) {
  const [st] = syncStateStore.use();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const storeOk = health?.store.configured;
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setMsg(null);
    await fn();
    setBusy(false);
    if (done && !syncStateStore.get().error) setMsg({ tone: "up", text: done });
  };
  const lastOk = Math.max(st.lastPullAt, st.lastPushAt);

  return (
    <Panel
      title="Sync between devices"
      right={
        st.enabled ? (
          <Chip tone={st.error ? "amber" : "up"}>{st.error ? "Needs attention" : "On"}</Chip>
        ) : (
          <Chip>Off</Chip>
        )
      }
    >
      <p className="text-muted-foreground m-0 text-[13px]">
        Keeps your paper account, journal, rulebook, risk settings, alerts and page preferences the same on your phone,
        tablet and computer. This browser locks the data with your passphrase before sending it, so the store only holds
        an unreadable copy. The bot&apos;s running state stays on each device.
      </p>
      <div className="mt-3 grid gap-3">
        {health && !storeOk ? (
          <StoreMissing />
        ) : !saved ? (
          <Note>Save the owner passphrase above first.</Note>
        ) : st.enabled ? (
          <>
            <p className="m-0 text-[13px]">
              {lastOk ? `Last synced ${when(lastOk)}.` : "Not synced yet."}{" "}
              <span className="text-muted-foreground">
                Changes go out within seconds; other devices check every two minutes and whenever you come back to them.
              </span>
            </p>
            {st.error && <Message msg={{ tone: "down", text: st.error }} />}
            {st.locked && (
              <Note>
                The server copy was locked with a different passphrase (it was changed, or another device saved a
                different one). Save the current passphrase on that device too, or replace the server copy with this
                device&apos;s data.
              </Note>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btn} disabled={busy} onClick={() => run(() => syncNow(), "Synced.")}>
                {busy ? "Syncing…" : "Sync now"}
              </button>
              {st.locked && (
                <button
                  type="button"
                  className={btn}
                  disabled={busy}
                  onClick={() =>
                    confirm("Replace the server copy with this device's data? Other devices then take this copy.") &&
                    run(replaceServerCopy, "The server copy now matches this device.")
                  }
                >
                  Replace server copy
                </button>
              )}
              <button
                type="button"
                className={btn}
                onClick={() => {
                  disableSync();
                  setMsg({ tone: "muted", text: "Sync is off on this device. Its data stays here." });
                }}
              >
                Turn off here
              </button>
              <button
                type="button"
                className={cn(btn, "border-down/50 text-down")}
                disabled={busy}
                onClick={async () => {
                  if (!confirm("Delete the synced copy from the server? Each device keeps its own data.")) return;
                  const err = await deleteServerCopy();
                  setMsg(err ? { tone: "down", text: err } : { tone: "muted", text: "Server copy deleted." });
                }}
              >
                Delete server copy
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="m-0 text-[13px]">
              Turn it on here and on each other device. The first device&apos;s settings win; trades from every device
              are kept.
            </p>
            <div>
              <button type="button" className={primary} disabled={busy} onClick={() => run(enableSync, "Sync is on.")}>
                Turn on sync
              </button>
            </div>
          </>
        )}
        <Message msg={msg} />
      </div>
    </Panel>
  );
}

// ---------- AI brief ----------

function AiPanel({ health }: { health: Health | null }) {
  const ai = health?.ai;
  return (
    <Panel
      title="AI market brief"
      right={
        ai &&
        (ai.provider ? (
          <Chip tone="up">
            {(ai.providers?.length ? ai.providers : [ai.provider]).map((p) => AI_PROVIDER_LABEL[p]).join(" → ")}
          </Chip>
        ) : (
          <Chip tone="amber">Off</Chip>
        ))
      }
    >
      <p className="text-muted-foreground m-0 text-[13px]">
        The AI market brief page can add a written read of gold, made from the same live numbers as the rule-based
        brief. The server writes one at most every 30 minutes and everyone shares it, so a free key goes a long way.
      </p>
      <ul className="m-0 mt-3 grid gap-1.5 pl-4 text-[13px]">
        <li>
          <b>Free, no Google project needed:</b> make a Groq API key at console.groq.com and add it as GROQ_API_KEY.
          Isobar picks the best open model the key can use; GROQ_MODEL pins one.
        </li>
        <li>
          <b>Free:</b> a Gemini API key from Google AI Studio as GEMINI_API_KEY. On the free tier Google may use prompts
          to improve its products; Isobar sends only market data.
        </li>
        <li>
          <b>Paid, optional:</b> ANTHROPIC_API_KEY adds Claude. ANTHROPIC_MODEL picks the model.
        </li>
      </ul>
      <Note>
        With more than one key, Isobar tries Claude, then Gemini, then Groq. If one fails or runs out of free quota, the
        next one writes the brief.
      </Note>
      {ai?.provider && (
        <Note>
          The current brief is from {AI_PROVIDER_LABEL[ai.provider]}
          {ai.model ? ` (${ai.model})` : ""}.
        </Note>
      )}
    </Panel>
  );
}

// ---------- MT5 ----------

function Mt5Panel({ health, saved }: { health: Health | null; saved: string }) {
  const storeOk = Boolean(health?.store.configured);
  const m = useMt5({ enabled: Boolean(saved && storeOk) });
  const [prefs, setPrefs] = mt5Prefs.use();
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [origin] = useState(() => (typeof window === "undefined" ? "" : window.location.origin));
  const d = m.data;
  const acc = d?.state?.account;

  const makeToken = async () => {
    if (d?.linked && !confirm("Make a new token? The EA stops reporting until you paste the new one into it.")) return;
    setBusy(true);
    const res = await ownerFetch("/api/mt5/token", { method: "POST" }).catch(() => null);
    if (res?.ok) {
      setToken(((await res.json()) as { token: string }).token);
      setMsg(null);
      void refreshMt5();
    } else setMsg({ tone: "down", text: res ? await errorOf(res) : "Can't reach the app server" });
    setBusy(false);
  };
  const unlink = async () => {
    if (!confirm("Disconnect the MT5 bridge? The EA's token stops working. Trades already in your journal stay."))
      return;
    const res = await ownerFetch("/api/mt5/token", { method: "DELETE" }).catch(() => null);
    setToken(null);
    setMsg(res?.ok ? { tone: "muted", text: "Disconnected." } : { tone: "down", text: "Couldn't disconnect" });
    void refreshMt5();
  };
  const importNow = async () => {
    setBusy(true);
    await refreshMt5(true);
    const n = importMt5Trades();
    setMsg({
      tone: n ? "up" : "muted",
      text: n ? `Added ${n} closed gold trade${n === 1 ? "" : "s"} to the journal.` : "No new closed gold trades.",
    });
    setBusy(false);
  };

  return (
    <Panel
      title="MT5 bridge"
      right={
        d?.connected ? (
          <Chip tone="up">Connected</Chip>
        ) : d?.linked ? (
          <Chip tone="amber">Not reporting</Chip>
        ) : (
          <Chip>Not set up</Chip>
        )
      }
    >
      <p className="text-muted-foreground m-0 text-[13px]">
        A small Expert Advisor in your MT5 terminal reports your balance, open positions and closed deals to Isobar, and
        can upload years of gold price history. It is read-only: it has no code that places, changes or closes orders.
        MT5 has to be running for it to report.
      </p>
      <div className="mt-3 grid gap-3">
        {health && !storeOk ? (
          <StoreMissing />
        ) : !saved ? (
          <Note>Save the owner passphrase first.</Note>
        ) : (
          <>
            {acc && (
              <div className="bg-muted/40 grid gap-1 rounded-lg p-3 text-[13px]">
                <div>
                  <b>
                    {acc.login} · {acc.server}
                  </b>{" "}
                  <span className="text-muted-foreground">{acc.tradeMode ?? ""}</span>
                </div>
                <div className="text-muted-foreground">
                  Balance {formatNumber(acc.balance, 2)} {acc.currency} · equity {formatNumber(acc.equity, 2)} ·{" "}
                  {d!.state!.positions.length} open position{d!.state!.positions.length === 1 ? "" : "s"} · gold symbol{" "}
                  {d!.state!.gold || "not found"}
                </div>
                <div className="text-muted-foreground text-xs">
                  Last report {when(d!.state!.at)} · EA {d!.state!.ea}
                </div>
              </div>
            )}
            {m.error && <Message msg={{ tone: "down", text: m.error }} />}
            {token && (
              <div className="grid gap-1.5">
                <Field label="Bridge token" hint="Shown once. Paste it into the EA's BridgeToken input.">
                  <input readOnly className={inputCls} value={token} onFocus={(e) => e.target.select()} />
                </Field>
                <div>
                  <button
                    type="button"
                    className={btn}
                    onClick={() =>
                      navigator.clipboard
                        .writeText(token)
                        .then(() => setMsg({ tone: "up", text: "Token copied." }))
                        .catch(() => setMsg({ tone: "down", text: "Copy it by hand." }))
                    }
                  >
                    Copy token
                  </button>
                </div>
              </div>
            )}
            <ol className="m-0 grid gap-1.5 pl-4 text-[13px]">
              <li>
                <a className="text-primary hover:underline" href="/downloads/IsobarBridge.mq5" download>
                  Download IsobarBridge.mq5
                </a>{" "}
                and copy it into MT5&apos;s MQL5/Experts folder (File → Open Data Folder). Open it in MetaEditor and
                press Compile.
              </li>
              <li>
                In MT5, Tools → Options → Expert Advisors: tick &quot;Allow WebRequest for listed URL&quot; and add{" "}
                <code className="text-foreground">{origin || "your Isobar address"}</code>.
              </li>
              <li>
                Make a bridge token below, then drag IsobarBridge onto any chart and fill in ServerUrl (
                {origin || "this site"}) and BridgeToken.
              </li>
            </ol>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={d?.linked ? btn : primary} disabled={busy} onClick={makeToken}>
                {d?.linked ? "Make a new token" : "Make a bridge token"}
              </button>
              {d?.linked && (
                <>
                  <button type="button" className={btn} disabled={busy} onClick={importNow}>
                    Import closed gold trades now
                  </button>
                  <button type="button" className={cn(btn, "border-down/50 text-down")} onClick={unlink}>
                    Disconnect
                  </button>
                </>
              )}
            </div>
            <Toggle
              checked={prefs.autoImport}
              onChange={(v) => setPrefs((p) => ({ ...p, autoImport: v }))}
              label="Add closed MT5 gold trades to the journal automatically"
            />
          </>
        )}
        <Message msg={msg} />
      </div>
    </Panel>
  );
}

// ---------- price history ----------

function useCoverage() {
  const [cov, setCov] = useState<Coverage[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const load = () =>
      coverage()
        .then(setCov)
        .catch((e: unknown) => setErr(e instanceof Error ? e.message : "This browser can't store history"));
    load();
    return onHistoryChange(load);
  }, []);
  return { cov, err };
}

/** Streams a file through the bar parser line by line, so big files don't load whole. */
async function parseFile(file: File, offsetMin: number, onProgress: (f: number) => void) {
  const p = new BarParser(offsetMin);
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  let read = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    read += value.length;
    const lines = (rest + value).split(/\r?\n/);
    rest = lines.pop() ?? "";
    for (const l of lines) p.push(l);
    onProgress(Math.min(1, read / Math.max(1, file.size)));
    await new Promise((r) => setTimeout(r, 0));
  }
  p.push(rest);
  return p.result();
}

const BAR_TZ_OPTIONS: { id: "auto" | BarTz; label: string }[] = [
  { id: "auto", label: "Automatic" },
  ...(Object.entries(BAR_TIMEZONES) as [BarTz, { label: string }][]).map(([id, v]) => ({ id, label: v.label })),
];

function HistoryPanel({ health, saved }: { health: Health | null; saved: string }) {
  const { cov, err } = useCoverage();
  const [tz, setTz] = useState<"auto" | BarTz>("auto");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const mt5 = useMt5({ enabled: Boolean(saved && health?.store.configured) });

  const importFile = async (file: File) => {
    if (file.size > 1024 * 1024 * 1024)
      return setMsg({ tone: "down", text: "That file is over 1 GB. Split it by year." });
    setMsg(null);
    setBusy("Reading… 0%");
    try {
      const head = new BarParser(0);
      head.push((await file.slice(0, 4096).text()).split(/\r?\n/, 1)[0] ?? "");
      const implied = head.detected.impliedTz;
      const brokerMin = mt5.data?.state ? mt5.data.state.offset / 60 : null;
      const zone: { min: number; label: string } =
        tz !== "auto"
          ? BAR_TIMEZONES[tz]
          : implied
            ? BAR_TIMEZONES[implied]
            : head.detected.format === "mt5" && brokerMin !== null
              ? {
                  min: brokerMin,
                  label: `your broker's server time (UTC${brokerMin >= 0 ? "+" : "−"}${Math.abs(brokerMin / 60)})`,
                }
              : head.detected.format === "mt5"
                ? BAR_TIMEZONES.server2
                : BAR_TIMEZONES.utc;
      const r = await parseFile(file, zone.min, (f) => setBusy(`Reading… ${Math.round(f * 100)}%`));
      const tf = tfFromSeconds(r.tfSeconds);
      if (!r.bars.length) {
        setMsg({
          tone: "down",
          text: `No price bars found in ${file.name}. It needs date/time, open, high, low and close columns.`,
        });
      } else if (!tf) {
        setMsg({
          tone: "down",
          text: `Couldn't tell the timeframe of ${file.name}: bars are ${r.tfSeconds ?? "?"} seconds apart.`,
        });
      } else {
        setBusy("Saving…");
        const { added } = await saveBars(tf, r.bars, file.name.slice(0, 40));
        setMsg({
          tone: "up",
          text:
            `Imported ${formatNumber(r.bars.length, 0)} ${tf} bars (${formatNumber(added, 0)} new) from ` +
            `${formatIstDate(r.bars[0].time * 1000)} to ${formatIstDate(r.bars[r.bars.length - 1].time * 1000)}, ` +
            `reading times as ${r.zoned ? "the file's own zone" : zone.label}.` +
            (r.skipped ? ` Skipped ${r.skipped} row${r.skipped === 1 ? "" : "s"} that weren't bars.` : ""),
        });
      }
    } catch (e) {
      setMsg({ tone: "down", text: e instanceof Error ? e.message : "Couldn't read that file" });
    }
    setBusy(null);
  };

  return (
    <Panel title="Price history for backtests">
      <p className="text-muted-foreground m-0 text-[13px]">
        The live feed gives a few months of candles. For years of gold history, import CSV files or let the MT5 bridge
        upload your broker&apos;s bars. History is kept in this browser (it doesn&apos;t sync; import it on each device
        you backtest on), and the Backtest page can run on it.
      </p>
      <div className="mt-3 grid gap-3">
        {err ? (
          <Message msg={{ tone: "down", text: err }} />
        ) : cov && cov.length ? (
          <TableWrap>
            <table className="w-full min-w-[520px] border-collapse text-[13px]">
              <thead>
                <tr>
                  <th className={th}>Timeframe</th>
                  <th className={th}>Bars</th>
                  <th className={th}>From</th>
                  <th className={th}>To</th>
                  <th className={th}>Source</th>
                  <th className={th}>
                    <span className="sr-only">Delete</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {cov.map((c) => (
                  <tr key={c.tf}>
                    <td className={td}>{c.tf}</td>
                    <td className={cn(td, "num")}>{formatNumber(c.count, 0)}</td>
                    <td className={cn(td, "whitespace-nowrap")}>{formatIstDate(c.first * 1000)}</td>
                    <td className={cn(td, "whitespace-nowrap")}>{formatIstDate(c.last * 1000)}</td>
                    <td className={cn(td, "text-muted-foreground max-w-[160px] truncate")} title={c.source}>
                      {c.source}
                    </td>
                    <td className={td}>
                      <button
                        type="button"
                        className="text-down min-h-9 text-xs hover:underline"
                        onClick={() => confirm(`Delete all ${c.tf} history from this browser?`) && void clearBars(c.tf)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        ) : cov ? (
          <Note>No history stored in this browser yet.</Note>
        ) : null}

        <div className="grid grid-cols-[1fr_auto] items-end gap-2 @max-[480px]:grid-cols-1">
          <Field
            label="Times in the file are in"
            hint="Automatic reads Dukascopy as UTC, HistData as EST and MT5 exports as your broker's time."
          >
            <select
              className={cn(inputCls, "font-sans")}
              value={tz}
              onChange={(e) => setTz(e.target.value as typeof tz)}
            >
              {BAR_TZ_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          <label
            className={cn(primary, "grid cursor-pointer place-items-center", busy && "pointer-events-none opacity-40")}
          >
            {busy ?? "Import bars CSV"}
            <input
              type="file"
              accept=".csv,.txt,.tsv,text/csv,text/plain"
              className="sr-only"
              disabled={Boolean(busy)}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void importFile(f);
              }}
            />
          </label>
        </div>
        <Message msg={msg} />

        {mt5.data?.linked && <Mt5Download connected={mt5.data.connected} />}

        <details className="text-[13px]">
          <summary className="text-primary min-h-10 cursor-pointer py-2">Where to get free gold history</summary>
          <ul className="text-muted-foreground m-0 grid gap-2 pl-4">
            <li>
              <b className="text-foreground">Your MT5 terminal</b> (best): the bridge above, or open View → Symbols →
              Bars, pick XAUUSD and a timeframe, Request, then Export Bars. Raise Tools → Options → Charts → Max bars in
              chart for more years.
            </li>
            <li>
              <b className="text-foreground">HistData.com</b>: free XAUUSD 1-minute files per year since 2009 (ASCII,
              &quot;Generic ASCII&quot; format). Times are EST.
            </li>
            <li>
              <b className="text-foreground">Dukascopy</b>: their historical data export page (free account) gives CSV
              in GMT. On your own computer,{" "}
              <code className="text-foreground">
                npx dukascopy-node -i xauusd -from 2015-01-01 -to 2026-12-01 -t h1 -f csv
              </code>{" "}
              downloads years of bars; their free feed limits how fast you can ask, so big ranges take a while.
            </li>
          </ul>
        </details>
      </div>
    </Panel>
  );
}

function Mt5Download({ connected }: { connected: boolean }) {
  const [tf, setTf] = useState<HistTf>("H1");
  const [bars, setBars] = useState("100000");
  const [job, setJob] = useState<HistoryJob | null>(null);
  const [status, setStatus] = useState<Msg>(null);
  const [saving, setSaving] = useState(false);

  // Follow the job until the EA has uploaded every part, then save the bars here and clear the server copy.
  useEffect(() => {
    if (!job || saving) return;
    let stop = false;
    const tick = async () => {
      if (stop) return;
      const res = await ownerFetch("/api/mt5/history").catch(() => null);
      if (stop) return;
      if (!res?.ok) {
        setStatus({ tone: "down", text: res ? await errorOf(res) : "Can't reach the app server" });
        return;
      }
      const j = ((await res.json()) as { job: HistoryJob | null }).job;
      if (!j || j.id !== job.id) {
        setStatus({ tone: "down", text: "The download was cancelled or expired." });
        setJob(null);
        return;
      }
      if (j.error) {
        setStatus({ tone: "down", text: `MT5 said: ${j.error}` });
        setJob(null);
        return;
      }
      if (j.total && (j.received ?? 0) >= j.total) {
        setSaving(true);
        let n = 0;
        for (let i = 0; i < j.total; i++) {
          setStatus({ tone: "muted", text: `Saving part ${i + 1} of ${j.total}…` });
          const r = await ownerFetch(`/api/mt5/history?id=${j.id}&chunk=${i}`).catch(() => null);
          if (!r?.ok) {
            setStatus({ tone: "down", text: `Part ${i + 1} is missing. Ask again.` });
            setSaving(false);
            setJob(null);
            return;
          }
          const chunk = ((await r.json()) as { bars: [number, number, number, number, number][] }).bars;
          const candles: Candle[] = chunk.map(([time, open, high, low, close]) => ({ time, open, high, low, close }));
          n += (await saveBars(j.tf, candles, `MT5 ${j.symbol ?? ""}`.trim())).added;
        }
        await ownerFetch("/api/mt5/history", { method: "DELETE" }).catch(() => null);
        setStatus({ tone: "up", text: `Saved ${formatNumber(n, 0)} new ${j.tf} bars from MT5.` });
        setSaving(false);
        setJob(null);
        return;
      }
      setStatus({
        tone: "muted",
        text: j.total
          ? `MT5 is uploading: part ${j.received ?? 0} of ${j.total}.`
          : j.sentAt
            ? "MT5 is reading its history…"
            : `Waiting for the EA to check in${connected ? "" : " (it isn't reporting right now: is MT5 running?)"}…`,
      });
      setTimeout(tick, 4000);
    };
    void tick();
    return () => {
      stop = true;
    };
  }, [job, saving, connected]);

  const start = async () => {
    setStatus(null);
    const res = await ownerFetch("/api/mt5/history", {
      method: "POST",
      body: JSON.stringify({ tf, bars: Math.round(Number(bars)) }),
    }).catch(() => null);
    if (!res?.ok) return setStatus({ tone: "down", text: res ? await errorOf(res) : "Can't reach the app server" });
    setJob(((await res.json()) as { job: HistoryJob }).job);
  };
  const barsOk = Number.isInteger(Number(bars)) && Number(bars) >= 100 && Number(bars) <= 500_000;

  return (
    <div className="grid gap-2 border-t pt-3">
      <b className="text-[13px] font-medium">Download gold history from MT5</b>
      <div className="grid grid-cols-[auto_1fr_auto] items-end gap-2 @max-[480px]:grid-cols-2">
        <Field label="Timeframe">
          <select className={cn(inputCls, "font-sans")} value={tf} onChange={(e) => setTf(e.target.value as HistTf)}>
            {HIST_TFS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Bars (up to 500,000)">
          <input inputMode="numeric" className={inputCls} value={bars} onChange={(e) => setBars(e.target.value)} />
        </Field>
        <button
          type="button"
          className={cn(btn, "@max-[480px]:col-span-2")}
          disabled={!barsOk || Boolean(job)}
          onClick={start}
        >
          {job ? "Downloading…" : "Download"}
        </button>
      </div>
      <Note>
        100,000 H1 bars is about 16 years. MT5 sends what its terminal has; raise Max bars in chart if it sends fewer.
      </Note>
      <Message msg={status} />
    </div>
  );
}
