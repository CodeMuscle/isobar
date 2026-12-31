"use client";

import { CATEGORY_LABELS, NOTIFY_CATEGORIES, NOTIFY_SEVERITIES, type NotifySeverity } from "@/lib/notify";
import { useEffect, useState } from "react";
import {
  Chip,
  Empty,
  Field,
  inputCls,
  Note,
  Page,
  PageHeader,
  Panel,
  Seg,
  Stat,
  StatGrid,
  TableWrap,
  td,
  th,
  Toggle,
} from "@/components/shell/page";
import { ALERT_GROUP, ALERT_TYPES, alertsStore, pushAlert, useAccount, type AlertType } from "@/hooks/use-account";
import { sendAlertToTelegram } from "@/components/shell/paper-engine";
import { useOwnerKey, writeOwnerKey as writeKey } from "@/hooks/use-owner";
import { rolloverStart } from "@/lib/analysis";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

type Filter = "all" | "unread" | "signals" | "trades" | "risk" | "system";
const when = (ms: number) => `${formatIstDay(ms)}, ${formatIstTime(ms)}`;

export function Alerts() {
  const { now } = useAccount();
  const [a, setA] = alertsStore.use();
  const [filter, setFilter] = useState<Filter>("all");
  const s = a.settings;
  const setS = (patch: Partial<typeof s>) => setA((x) => ({ ...x, settings: { ...x.settings, ...patch } }));

  const unread = a.items.filter((i) => !i.read).length;
  const today = a.items.filter((i) => i.time >= rolloverStart(now)).length;
  const list = a.items.filter((i) =>
    filter === "all" ? true : filter === "unread" ? !i.read : ALERT_GROUP[i.type] === filter,
  );
  const count = (t: AlertType) => a.items.filter((i) => i.type === t).length;

  return (
    <Page>
      <PageHeader title="Alert center" subtitle="Signals, trades, risk and system alerts" />
      <StatGrid>
        <Stat
          label="Notifications"
          value={s.enabled ? "On" : "Off"}
          tone={s.enabled ? "up" : "down"}
          sub={s.enabled ? "Alerts are recorded and shown" : "Nothing is recorded"}
        />
        <Stat label="Unread" value={unread} tone={unread ? "amber" : undefined} sub={`${a.items.length} in history`} />
        <Stat label="Today" value={today} sub="Since the 17:00 New York rollover" />
        <Stat
          label="Telegram"
          value={s.telegram ? "On" : "Off"}
          tone={s.telegram ? "up" : undefined}
          sub={s.telegram ? "New alerts go to your Telegram chat" : "Only shown in this browser"}
        />
      </StatGrid>

      <Panel
        title="Alert history"
        right={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!unread}
              onClick={() => setA((x) => ({ ...x, items: x.items.map((i) => ({ ...i, read: true })) }))}
              className="min-h-9 rounded-lg border px-3 text-[13px] disabled:opacity-40 pointer-coarse:min-h-10"
            >
              Mark all read
            </button>
            <button
              type="button"
              onClick={() => pushAlert("feed", "Test alert from the Alert center. Everything is working.")}
              className="min-h-9 rounded-lg border px-3 text-[13px] pointer-coarse:min-h-10"
            >
              Send a test alert
            </button>
            <button
              type="button"
              disabled={!a.items.length}
              onClick={() => setA((x) => ({ ...x, items: [] }))}
              className="text-down min-h-9 rounded-lg border px-3 text-[13px] disabled:opacity-40 pointer-coarse:min-h-10"
            >
              Clear history
            </button>
          </div>
        }
      >
        <Seg
          className="mb-3"
          label="Filter"
          value={filter}
          onChange={setFilter}
          options={[
            { id: "all", label: "All" },
            { id: "unread", label: "Unread" },
            { id: "signals", label: "Signals" },
            { id: "trades", label: "Trades" },
            { id: "risk", label: "Risk" },
            { id: "system", label: "System" },
          ]}
        />
        {list.length ? (
          <TableWrap>
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr>
                  <th className={th}>Time IST</th>
                  <th className={th}>Type</th>
                  <th className={th}>Message</th>
                  <th className={th}>Telegram</th>
                  <th className={th} />
                </tr>
              </thead>
              <tbody>
                {list.slice(0, 100).map((i) => (
                  <tr key={i.id} className={cn(!i.read && "bg-primary/5")}>
                    <td className={cn(td, "whitespace-nowrap")}>{when(i.time)}</td>
                    <td className={cn(td, "whitespace-nowrap")}>
                      <Chip
                        tone={
                          i.type === "buy" || i.type === "target"
                            ? "up"
                            : i.type === "sell" || i.type === "stop" || i.type === "dayloss"
                              ? "down"
                              : i.type === "spread" || i.type === "news"
                                ? "amber"
                                : "blue"
                        }
                      >
                        {ALERT_TYPES[i.type]}
                      </Chip>
                    </td>
                    <td className={cn(td, "whitespace-pre-line")}>{i.message}</td>
                    <td className={cn(td, "text-muted-foreground whitespace-nowrap", i.tg === "failed" && "text-down")}>
                      {i.tg === "sent" ? "Sent" : i.tg === "failed" ? "Failed" : "No"}
                    </td>
                    <td className={td}>
                      {i.read ? (
                        <span className="text-muted-foreground text-xs">Read</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setA((x) => ({
                              ...x,
                              items: x.items.map((y) => (y.id === i.id ? { ...y, read: true } : y)),
                            }))
                          }
                          className="text-primary min-h-9 text-xs whitespace-nowrap hover:underline"
                        >
                          Mark read
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        ) : (
          <Empty>No alerts here yet.</Empty>
        )}
      </Panel>

      <div className="grid grid-cols-3 gap-6 @max-[1100px]:grid-cols-2 @max-[720px]:grid-cols-1">
        <Panel title="Alert types">
          <ul className="m-0 grid list-none gap-1.5 p-0 text-[13px]">
            {(Object.keys(ALERT_TYPES) as AlertType[]).map((t) => (
              <li key={t} className="flex items-center justify-between gap-2">
                <span>{ALERT_TYPES[t]}</span>
                <span className="text-muted-foreground text-xs">{count(t)} in history</span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Alert conditions">
          <div className="grid gap-3">
            <Toggle checked={s.enabled} onChange={(v) => setS({ enabled: v })} label="Record alerts" />
            <Toggle checked={s.popups} onChange={(v) => setS({ popups: v })} label="Show pop-ups on this device" />
            <Field label="Signal alerts need at least" hint="confirmations of 6">
              <input
                type="number"
                min={0}
                max={6}
                className={inputCls}
                value={s.minConfirm}
                onChange={(e) =>
                  setS({ minConfirm: Math.max(0, Math.min(6, Math.round(Number(e.target.value) || 0))) })
                }
              />
            </Field>
            <Field label="Spread too high above" hint="$ per ounce on XAUUSD">
              <input
                type="number"
                min={0}
                step="0.01"
                className={inputCls}
                value={s.spreadAbove}
                onChange={(e) => setS({ spreadAbove: Math.max(0, Number(e.target.value) || 0) })}
              />
            </Field>
            <Field label="Economic news alert" hint="minutes before high-impact US data">
              <input
                type="number"
                min={0}
                className={inputCls}
                value={s.newsMinutes}
                onChange={(e) => setS({ newsMinutes: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
              />
            </Field>
          </div>
          <Note>
            Stop-loss, take-profit, entry, risk-limit and bot alerts fire when the event happens. Alerts run while
            Isobar is open in a tab.
          </Note>
        </Panel>
        <TelegramPanel on={s.telegram} setOn={(v) => setS({ telegram: v })} />
      </div>
    </Page>
  );
}

interface ServerStatus {
  configured: boolean;
  passphraseSet: boolean;
  incidents?: { title: string; category: string; since: number }[];
  recent?: { time: number; title: string; severity: string; status: string; error?: string }[];
}

function TelegramPanel({ on, setOn }: { on: boolean; setOn: (v: boolean) => void }) {
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [statusErr, setStatusErr] = useState(false);
  const saved = useOwnerKey();
  const [draft, setDraft] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/alerts/telegram", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: ServerStatus) => setStatus(j))
      .catch(() => setStatusErr(true));
  }, []);

  const ready = Boolean(status?.configured && status.passphraseSet);
  const test = async (key: string) => {
    setBusy(true);
    const r = await sendAlertToTelegram(
      key,
      {
        category: "platform",
        severity: "info",
        title: "Test alert",
        fields: [
          ["Event", "Connection test from the Alert center"],
          ["Status", "Isobar can reach your Telegram chat"],
        ],
        time: Date.now(),
      },
      true,
    );
    setBusy(false);
    setResult(r.ok ? { ok: true, text: "Sent. Check your Telegram chat." } : { ok: false, text: r.error });
    return r.ok;
  };

  return (
    <Panel title="Telegram" className="@max-[1100px]:col-span-full">
      <p className="m-0 text-[13px]">
        Server:{" "}
        {statusErr ? (
          <span className="text-down">can&apos;t reach the app server</span>
        ) : !status ? (
          "checking…"
        ) : status.configured && status.passphraseSet ? (
          <span className="text-up">bot connected</span>
        ) : (
          <span className="text-amber">{!status.configured ? "no bot set up" : "no ISOBAR_PASSPHRASE set"}</span>
        )}
      </p>
      {status && !ready && (
        <p className="text-muted-foreground m-0 mt-2 text-xs">
          The owner sets TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID and ISOBAR_PASSPHRASE in the server&apos;s environment
          (Vercel → Settings → Environment Variables), then redeploys. The README has the steps.
        </p>
      )}
      {ready && (
        <div className="mt-3 grid gap-3">
          {saved ? (
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <Chip tone="up">Passphrase saved in this browser</Chip>
              <button
                type="button"
                onClick={() => writeKey("")}
                className="text-muted-foreground min-h-9 text-xs hover:underline"
              >
                Forget it
              </button>
            </div>
          ) : (
            <form
              className="grid gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!draft) return;
                if (await test(draft)) {
                  writeKey(draft);
                  setDraft("");
                }
              }}
            >
              <Field
                label="Owner passphrase"
                hint="The ISOBAR_PASSPHRASE you set on the server. Kept in this browser only; sync and MT5 use it too."
              >
                <input
                  type="password"
                  autoComplete="off"
                  className={inputCls}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
              </Field>
              <button
                type="submit"
                disabled={!draft || busy}
                className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-40"
              >
                {busy ? "Checking…" : "Save and send a test"}
              </button>
            </form>
          )}
          <Toggle checked={on} onChange={setOn} label="Send new alerts to Telegram" />
          {saved && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void test(saved)}
              className="min-h-10 rounded-lg border px-4 text-sm disabled:opacity-40"
            >
              {busy ? "Sending…" : "Send a test message"}
            </button>
          )}
          {on && !saved && (
            <p className="text-amber m-0 text-xs">Save the passphrase first, or alerts can&apos;t be sent.</p>
          )}
          {on && <TelegramChoices />}
          {status?.incidents && status.incidents.length > 0 && (
            <div className="grid gap-1.5">
              <h3 className="m-0 text-[13px] font-medium">Open problems the server is watching</h3>
              <ul className="m-0 grid list-none gap-1 p-0 text-[13px]">
                {status.incidents.map((i) => (
                  <li key={i.title + i.since} className="flex flex-wrap gap-x-2">
                    <span className="text-down">{i.title}</span>
                    <span className="text-muted-foreground">
                      {i.category} · since {formatIstTime(i.since)} IST
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {status?.recent && status.recent.length > 0 && (
            <details className="text-[13px]">
              <summary className="text-muted-foreground min-h-9 cursor-pointer py-2">
                Recent Telegram deliveries from the server ({status.recent.length})
              </summary>
              <ul className="m-0 grid list-none gap-1 p-0">
                {status.recent.map((d, n) => (
                  <li key={n} className="flex flex-wrap gap-x-2">
                    <span className="num text-muted-foreground">{formatIstTime(d.time)}</span>
                    <span>{d.title}</span>
                    <span
                      className={
                        d.status === "sent" ? "text-up" : d.status === "failed" ? "text-down" : "text-muted-foreground"
                      }
                    >
                      {d.status === "suppressed"
                        ? "held back (repeat)"
                        : d.status === "filtered"
                          ? "not wanted"
                          : d.status}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {result && (
        <p role="status" className={cn("m-0 mt-2 text-[13px]", result.ok ? "text-up" : "text-down")}>
          {result.text}
        </p>
      )}
      <Note>
        The bot token stays on the server; this page never sees it. Messages go out from whichever open tab runs the
        alerts, at most 20 a minute.
      </Note>
    </Panel>
  );
}

const SEVERITY_LABELS: Record<NotifySeverity, string> = {
  info: "Everything, including trade opens and closes",
  warning: "Warnings and failures only",
  critical: "Failures only",
};

/** What goes to Telegram from this browser: by category and by how urgent it is. */
function TelegramChoices() {
  const [a, setA] = alertsStore.use();
  const cats = a.settings.tgCats ?? [...NOTIFY_CATEGORIES];
  const set = (patch: Partial<typeof a.settings>) => setA((x) => ({ ...x, settings: { ...x.settings, ...patch } }));
  return (
    <fieldset className="m-0 grid gap-2 border-0 p-0">
      <legend className="mb-1 text-[13px] font-medium">What to send</legend>
      <label className="grid gap-1 text-[13px]">
        <span className="text-muted-foreground text-xs">How urgent</span>
        <select
          className={inputCls}
          value={a.settings.tgMin ?? "info"}
          onChange={(e) => set({ tgMin: e.target.value as NotifySeverity })}
        >
          {NOTIFY_SEVERITIES.map((s) => (
            <option key={s} value={s}>
              {SEVERITY_LABELS[s]}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 @max-[480px]:grid-cols-1">
        {NOTIFY_CATEGORIES.map((c) => (
          <label key={c} className="flex min-h-9 items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              className="size-4"
              checked={cats.includes(c)}
              onChange={(e) =>
                set({ tgCats: e.target.checked ? [...new Set([...cats, c])] : cats.filter((x) => x !== c) })
              }
            />
            {CATEGORY_LABELS[c]}
          </label>
        ))}
      </div>
      <p className="text-muted-foreground m-0 text-xs">
        The same problem is sent once every 15 minutes at most; repeats are counted in the next message. Server-side
        problems (a feed down, an AI provider failing) are sent even with no tab open, once the server is running.
      </p>
    </fieldset>
  );
}
