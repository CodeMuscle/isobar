"use client";

import { openTradeDetail } from "@/hooks/use-chats";
import { useRef, useState } from "react";
import {
  Chip,
  Empty,
  Field,
  inputCls,
  Loading,
  Note,
  Page,
  PageHeader,
  Panel,
  PaperNotice,
  Seg,
  TableWrap,
  td,
  th,
} from "@/components/shell/page";
import { useAccount } from "@/hooks/use-account";
import { addClosed, deskStore, removeClosed, updateClosed } from "@/hooks/use-desk";
import { importMt5Trades, mt5Prefs, refreshMt5, useMt5 } from "@/hooks/use-mt5";
import { useOwnerKey } from "@/hooks/use-owner";
import { primarySession, SESSION_LABEL, strategyOf } from "@/lib/account";
import { exportTrades, importTrades, istStamp, TIMEZONES } from "@/lib/csv";
import { validateLevels, type ClosedTrade } from "@/lib/desk";
import { formatNumber } from "@/lib/format";
import { STRATEGY_NAMES } from "@/lib/strategies";
import { formatIstDay, formatIstTime, IST_OFFSET_MS } from "@/lib/time";
import { cn } from "@/lib/utils";
import { money } from "./strategy-analytics";

const PAGE = 25;
const when = (ms: number) => `${formatIstDay(ms)}, ${formatIstTime(ms)}`;
const px = (v: number | null) => (v === null ? "—" : formatNumber(v, 2));
const btn =
  "min-h-10 rounded-lg border px-3.5 text-[13px] font-medium whitespace-nowrap hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50";

type Show = "all" | "win" | "loss";
type Zone = keyof typeof TIMEZONES;
const ZONES: { id: Zone; label: string }[] = [
  { id: "server2", label: "Broker server time (UTC+2)" },
  { id: "server3", label: "Broker server time (UTC+3)" },
  { id: "utc", label: "UTC" },
  { id: "ist", label: "IST" },
];

/** A datetime-local value read as IST wall-clock time. */
const fromIstInput = (v: string) => (v ? Date.parse(`${v}:00Z`) - IST_OFFSET_MS : NaN);
const toIstInput = (ms: number) => istStamp(ms).slice(0, 16).replace(" ", "T");

/** Deletes a trade; an MT5 one is remembered so the bridge doesn't add it back. */
function forget(id: string) {
  if (id.startsWith("mt5-")) mt5Prefs.set((p) => ({ ...p, ignored: [...p.ignored, id].slice(-2000) }));
  removeClosed(id);
}

export function Journal() {
  const { desk, ready, now } = useAccount();
  const [show, setShow] = useState<Show>("all");
  const [strategy, setStrategy] = useState("all");
  const [limit, setLimit] = useState(PAGE);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "up" | "down" | "muted"; text: string } | null>(null);
  const [prefs] = mt5Prefs.use();
  const mt5 = useMt5({ enabled: Boolean(useOwnerKey()), deals: prefs.autoImport });

  const all = [...desk.closed].sort((a, b) => b.openedAt - a.openedAt);
  const strategies = [...new Set(all.map(strategyOf))].sort();
  const rows = all.filter(
    (t) =>
      (show === "all" || (show === "win" ? t.pnl > 0 : t.pnl <= 0)) &&
      (strategy === "all" || strategyOf(t) === strategy),
  );
  const net = rows.reduce((a, t) => a + t.pnl, 0);
  const wins = rows.filter((t) => t.pnl > 0).length;

  const csv = () => exportTrades(rows);
  const download = () => {
    const url = URL.createObjectURL(new Blob([csv()], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `isobar-journal-${istStamp(now).slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(csv());
      setMessage({ tone: "up", text: `Copied ${rows.length} trade${rows.length === 1 ? "" : "s"} as CSV.` });
    } catch {
      setMessage({ tone: "down", text: "The browser did not allow copying. Use Export CSV report instead." });
    }
  };

  return (
    <Page>
      <PageHeader title="Trade journal" subtitle="Closed trades · paper account and imports" />
      <PaperNotice />
      <datalist id="journal-strategies">
        {STRATEGY_NAMES.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>

      <Panel
        title="Journal"
        right={
          mt5.data?.connected ? (
            <Chip tone="up">MT5 connected</Chip>
          ) : mt5.data?.linked ? (
            <Chip tone="amber">MT5 not reporting</Chip>
          ) : (
            <Chip>MT5 not set up</Chip>
          )
        }
      >
        <p className="text-muted-foreground m-0 text-[13px]">
          {mt5.data?.linked
            ? prefs.autoImport
              ? "Closed XAUUSD trades from your MT5 account are added automatically. "
              : "Your MT5 bridge is set up: import its closed XAUUSD trades with the button below. "
            : "Set up the read-only MT5 bridge in Sync & connections to import trades automatically. "}
          You can also add a trade by hand or import a CSV file exported from MT5 or your broker. Only XAUUSD rows are
          imported.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className={cn(btn, adding && "bg-accent")}
            aria-expanded={adding}
            onClick={() => setAdding((v) => !v)}
          >
            Add manual trade
          </button>
          <ImportButton onDone={setMessage} />
          {mt5.data?.linked && (
            <button
              type="button"
              className={btn}
              onClick={async () => {
                await refreshMt5(true);
                const n = importMt5Trades();
                setMessage(
                  n
                    ? { tone: "up", text: `Added ${n} closed MT5 trade${n === 1 ? "" : "s"}.` }
                    : { tone: "muted", text: "No new closed XAUUSD trades on MT5." },
                );
              }}
            >
              Import MT5 trades
            </button>
          )}
          <button type="button" className={btn} disabled={!rows.length} onClick={download}>
            Export CSV report
          </button>
          <button type="button" className={btn} disabled={!rows.length} onClick={copy}>
            Copy CSV
          </button>
        </div>
        {message && (
          <p
            role="status"
            className={cn(
              "m-0 mt-3 text-[13px]",
              message.tone === "up" && "text-up",
              message.tone === "down" && "text-down",
              message.tone === "muted" && "text-muted-foreground",
            )}
          >
            {message.text}
          </p>
        )}
        {adding && (
          <ManualForm
            now={now}
            onCancel={() => setAdding(false)}
            onSaved={(t) => {
              setAdding(false);
              setMessage({
                tone: "up",
                text: `Added ${t.side === 1 ? "buy" : "sell"} at ${px(t.entry)}: ${money(t.pnl)}.`,
              });
            }}
          />
        )}
      </Panel>

      <Panel
        title="Trades"
        right={
          <>
            <Seg
              label="Showing"
              value={show}
              onChange={(v) => {
                setShow(v);
                setLimit(PAGE);
              }}
              options={[
                { id: "all", label: "All trades" },
                { id: "win", label: "Winning" },
                { id: "loss", label: "Losing" },
              ]}
            />
            <select
              aria-label="Strategy"
              className={cn(inputCls, "w-auto min-w-[180px] font-sans")}
              value={strategy}
              onChange={(e) => {
                setStrategy(e.target.value);
                setLimit(PAGE);
              }}
            >
              <option value="all">All strategies</option>
              {strategies.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </>
        }
      >
        {!ready ? (
          <Loading label="Loading the journal…" rows={4} />
        ) : !all.length ? (
          <Empty>No closed trades yet. Close a paper trade, add one by hand, or import a CSV file.</Empty>
        ) : (
          <>
            <p className="m-0 mb-3 text-[13px]">
              <span className="num">{rows.length}</span> trade{rows.length === 1 ? "" : "s"} · net{" "}
              <span className={cn("num", net > 0 ? "text-up" : net < 0 ? "text-down" : undefined)}>{money(net)}</span>
              {rows.length > 0 && (
                <>
                  {" "}
                  · win rate <span className="num">{Math.round((wins / rows.length) * 100)}%</span>
                </>
              )}
            </p>
            {rows.length ? (
              <>
                <ul className="m-0 hidden list-none gap-2 p-0 @max-[640px]:grid">
                  {rows.slice(0, limit).map((t) => (
                    <TradeCard
                      key={t.id}
                      t={t}
                      open={openId === t.id}
                      onToggle={() => setOpenId((v) => (v === t.id ? null : t.id))}
                    />
                  ))}
                </ul>
                <TableWrap className="@max-[640px]:hidden">
                  <table className="w-full min-w-[900px] border-collapse text-[13px]">
                    <thead>
                      <tr>
                        {[
                          "Opened (IST)",
                          "Side",
                          "Entry",
                          "Exit",
                          "Stop loss",
                          "Take profit",
                          "Lots",
                          "P/L",
                          "Strategy",
                          "Session",
                          "Notes",
                          "",
                        ].map((h, i) => (
                          <th key={i} className={th}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, limit).map((t) => (
                        <TradeRow
                          key={t.id}
                          t={t}
                          open={openId === t.id}
                          onToggle={() => setOpenId((v) => (v === t.id ? null : t.id))}
                        />
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              </>
            ) : (
              <Empty>No trades match these filters.</Empty>
            )}
            {rows.length > limit && (
              <button type="button" className={cn(btn, "mt-3 w-full")} onClick={() => setLimit((v) => v + PAGE)}>
                Show more ({rows.length - limit} left)
              </button>
            )}
          </>
        )}
        <Note>
          Session is where the trade opened. Times are IST. P/L includes whatever the import file counted (commission
          and swap are not added separately).
        </Note>
      </Panel>
    </Page>
  );
}

function TradeEditor({ t, onClose }: { t: ClosedTrade; onClose: () => void }) {
  const [note, setNote] = useState(t.note ?? "");
  const [strategy, setStrategy] = useState(t.strategy ?? "");
  const [confirm, setConfirm] = useState(false);
  const save = () => {
    updateClosed(t.id, { note: note.trim() || undefined, strategy: strategy.trim() || undefined });
    onClose();
  };
  return (
    <>
      <div className="grid max-w-[880px] grid-cols-[1fr_2fr] gap-6 @max-[640px]:grid-cols-1">
        <Field label="Strategy">
          <input
            className={cn(inputCls, "font-sans")}
            list="journal-strategies"
            value={strategy}
            placeholder="Manual"
            onChange={(e) => setStrategy(e.target.value)}
          />
        </Field>
        <Field label="Notes">
          <input
            className={cn(inputCls, "font-sans")}
            value={note}
            maxLength={500}
            placeholder="What went right or wrong?"
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </div>
      <p className="text-muted-foreground m-0 mt-2 text-xs">
        Closed {when(t.closedAt)}
        {t.origin === "mt5" ? " · from MT5" : ""}
        {t.reason ? ` · ${t.reason === "import" ? "imported" : `exit: ${t.reason}`}` : ""}
        {t.tf ? ` · ${t.tf}` : ""}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={save}
          className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium"
        >
          Save
        </button>
        <button type="button" className={btn} onClick={onClose}>
          Cancel
        </button>
        {confirm ? (
          <>
            <button type="button" className={cn(btn, "border-down/50 text-down")} onClick={() => forget(t.id)}>
              Yes, delete this trade
            </button>
            <button type="button" className={btn} onClick={() => setConfirm(false)}>
              Keep it
            </button>
          </>
        ) : (
          <button type="button" className={cn(btn, "text-down ml-auto")} onClick={() => setConfirm(true)}>
            Delete
          </button>
        )}
      </div>
    </>
  );
}

function TradeRow({ t, open, onToggle }: { t: ClosedTrade; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr>
        <td className={cn(td, "whitespace-nowrap")}>
          {formatIstDay(t.openedAt)}
          <span className="text-muted-foreground block text-xs">{formatIstTime(t.openedAt)}</span>
        </td>
        <td className={td}>
          <span className={cn("font-medium", t.side === 1 ? "text-up" : "text-down")}>
            {t.side === 1 ? "BUY" : "SELL"}
          </span>
          {t.symbol !== "XAUUSD" && <span className="text-muted-foreground ml-1 text-xs">{t.symbol}</span>}
        </td>
        <td className={cn(td, "num")}>{px(t.entry)}</td>
        <td className={cn(td, "num")}>{px(t.exit)}</td>
        <td className={cn(td, "num")}>{px(t.stop)}</td>
        <td className={cn(td, "num")}>{px(t.target)}</td>
        <td className={cn(td, "num")}>{t.lots.toFixed(2)}</td>
        <td className={cn(td, "num font-medium whitespace-nowrap", t.pnl > 0 ? "text-up" : t.pnl < 0 && "text-down")}>
          {money(t.pnl)}
        </td>
        <td className={cn(td, "min-w-[120px]")}>
          {strategyOf(t)}
          {t.origin === "import" && (
            <Chip className="ml-1.5" title="Imported from a CSV file">
              CSV
            </Chip>
          )}
        </td>
        <td className={cn(td, "min-w-[84px]")}>{SESSION_LABEL[primarySession(t.openedAt)]}</td>
        <td className={cn(td, "text-muted-foreground max-w-[160px] truncate")} title={t.note}>
          {t.note || "–"}
        </td>
        <td className={cn(td, "text-right whitespace-nowrap")}>
          <button
            type="button"
            onClick={() => openTradeDetail(t.id)}
            className="text-primary min-h-9 rounded-md px-2 text-[13px] font-medium hover:underline pointer-coarse:min-h-10"
          >
            Details
          </button>
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggle}
            className="text-primary min-h-9 rounded-md px-2 text-[13px] font-medium hover:underline pointer-coarse:min-h-10"
          >
            {open ? "Close" : "Open"}
          </button>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={12} className={cn(td, "bg-muted/40")}>
            <TradeEditor t={t} onClose={onToggle} />
          </td>
        </tr>
      )}
    </>
  );
}

/** Phones: one card per trade instead of a twelve-column table. */
function TradeCard({ t, open, onToggle }: { t: ClosedTrade; open: boolean; onToggle: () => void }) {
  return (
    <li className="bg-background/40 rounded-xl border p-3 text-[13px]">
      <div className="flex items-start gap-2">
        <div className="min-w-0">
          <span className={cn("font-medium", t.side === 1 ? "text-up" : "text-down")}>
            {t.side === 1 ? "BUY" : "SELL"}
          </span>
          {t.symbol !== "XAUUSD" && <span className="text-muted-foreground ml-1 text-xs">{t.symbol}</span>}
          <span className="text-muted-foreground"> · {when(t.openedAt)}</span>
          <div className="mt-0.5 truncate">
            {strategyOf(t)}
            <span className="text-muted-foreground"> · {SESSION_LABEL[primarySession(t.openedAt)]}</span>
          </div>
        </div>
        <span
          className={cn("num ml-auto font-medium whitespace-nowrap", t.pnl > 0 ? "text-up" : t.pnl < 0 && "text-down")}
        >
          {money(t.pnl)}
        </span>
      </div>
      <dl className="num m-0 mt-2 grid grid-cols-3 gap-x-3 gap-y-1 text-xs">
        {(
          [
            ["Entry", px(t.entry)],
            ["Exit", px(t.exit)],
            ["Lots", t.lots.toFixed(2)],
            ["Stop", px(t.stop)],
            ["Target", px(t.target)],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-muted-foreground font-sans">{k}</dt>
            <dd className="m-0">{v}</dd>
          </div>
        ))}
        <div className="flex items-end justify-end">
          <button
            type="button"
            onClick={() => openTradeDetail(t.id)}
            className="text-primary min-h-10 rounded-md px-2 font-sans text-[13px] font-medium"
          >
            Details
          </button>
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggle}
            className="text-primary min-h-10 rounded-md px-2 font-sans text-[13px] font-medium"
          >
            {open ? "Close" : "Open"}
          </button>
        </div>
      </dl>
      {t.note && !open && <p className="text-muted-foreground m-0 mt-2 text-xs">{t.note}</p>}
      {open && (
        <div className="mt-3 border-t pt-3">
          <TradeEditor t={t} onClose={onToggle} />
        </div>
      )}
    </li>
  );
}

function ImportButton({ onDone }: { onDone: (m: { tone: "up" | "down" | "muted"; text: string }) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [zone, setZone] = useState<Zone>("server2");
  const read = async (file: File) => {
    if (file.size > 5_000_000) {
      onDone({ tone: "down", text: "That file is over 5 MB. Export a shorter date range." });
      return;
    }
    const text = await file.text();
    const r = importTrades(text, TIMEZONES[zone], () => crypto.randomUUID());
    // Skip rows already in the journal (same open time, side, lots and entry).
    const desk = deskStore.get();
    const key = (t: ClosedTrade) => `${t.openedAt}|${t.side}|${t.lots}|${t.entry}`;
    const have = new Set(desk.closed.map(key));
    const fresh = r.trades.filter((t) => !have.has(key(t)));
    if (fresh.length) addClosed(fresh);
    const parts = [`Imported ${fresh.length} gold trade${fresh.length === 1 ? "" : "s"}.`];
    if (r.trades.length > fresh.length) parts.push(`${r.trades.length - fresh.length} already in the journal.`);
    if (r.otherSymbols)
      parts.push(`${r.otherSymbols} row${r.otherSymbols === 1 ? "" : "s"} for other symbols left out.`);
    if (r.skipped.length)
      parts.push(
        `${r.skipped.length} row${r.skipped.length === 1 ? "" : "s"} skipped (row ${r.skipped[0].row}: ${r.skipped[0].why}).`,
      );
    onDone({ tone: fresh.length ? "up" : r.skipped.length ? "down" : "muted", text: parts.join(" ") });
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" className={btn} onClick={() => ref.current?.click()}>
        Import from CSV file
      </button>
      <select
        aria-label="Times in the file are"
        title="Times in the file are"
        className={cn(inputCls, "w-auto font-sans text-[13px]")}
        value={zone}
        onChange={(e) => setZone(e.target.value as Zone)}
      >
        {ZONES.map((z) => (
          <option key={z.id} value={z.id}>
            Times in file: {z.label}
          </option>
        ))}
      </select>
      <input
        ref={ref}
        type="file"
        accept=".csv,.txt,text/csv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void read(f);
        }}
      />
    </span>
  );
}

function ManualForm({
  now,
  onCancel,
  onSaved,
}: {
  now: number;
  onCancel: () => void;
  onSaved: (t: ClosedTrade) => void;
}) {
  const [f, setF] = useState(() => ({
    side: "1" as "1" | "-1",
    opened: toIstInput(now - 3_600_000),
    closed: toIstInput(now),
    lots: "0.50",
    entry: "",
    exit: "",
    stop: "",
    target: "",
    strategy: "",
    note: "",
  }));
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((v) => ({ ...v, [k]: e.target.value }));
  const n = (s: string) => (s.trim() === "" ? null : Number(s));

  const submit = () => {
    const side = Number(f.side) as 1 | -1;
    const lots = n(f.lots);
    const entry = n(f.entry);
    const exit = n(f.exit);
    const stop = n(f.stop);
    const target = n(f.target);
    const openedAt = fromIstInput(f.opened);
    const closedAt = fromIstInput(f.closed);
    const bad = [lots, entry, exit, stop, target].some((v) => v !== null && (!Number.isFinite(v) || v <= 0));
    if (bad || lots === null || entry === null || exit === null)
      return setError("Enter lots, entry and exit as positive numbers.");
    if (!Number.isFinite(openedAt) || !Number.isFinite(closedAt)) return setError("Enter both times.");
    if (closedAt < openedAt) return setError("The trade cannot close before it opened.");
    if (closedAt > now + 60_000) return setError("The close time is in the future.");
    const lv = validateLevels(side, entry, stop, target);
    if (lv) return setError(lv);
    const t: ClosedTrade = {
      id: crypto.randomUUID(),
      symbol: "XAUUSD",
      side,
      lots,
      entry,
      exit,
      stop,
      target,
      openedAt,
      closedAt,
      pnl: (exit - entry) * side * lots * 100,
      reason: "manual",
      origin: "manual",
      strategy: f.strategy.trim() || undefined,
      note: f.note.trim() || undefined,
    };
    addClosed([t]);
    onSaved(t);
  };

  const preview = (() => {
    const lots = n(f.lots);
    const entry = n(f.entry);
    const exit = n(f.exit);
    if (!lots || !entry || !exit) return null;
    return (exit - entry) * Number(f.side) * lots * 100;
  })();

  return (
    <form
      className="mt-4 grid gap-3 border-t pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="grid grid-cols-4 gap-6 @max-[900px]:grid-cols-2 @max-[420px]:grid-cols-1">
        <Field label="Side">
          <select className={cn(inputCls, "font-sans")} value={f.side} onChange={set("side")}>
            <option value="1">Buy</option>
            <option value="-1">Sell</option>
          </select>
        </Field>
        <Field label="Opened (IST)">
          <input type="datetime-local" className={inputCls} value={f.opened} onChange={set("opened")} required />
        </Field>
        <Field label="Closed (IST)">
          <input type="datetime-local" className={inputCls} value={f.closed} onChange={set("closed")} required />
        </Field>
        <Field label="Lots" hint="1 lot = 100 oz">
          <input inputMode="decimal" className={inputCls} value={f.lots} onChange={set("lots")} required />
        </Field>
        <Field label="Entry">
          <input inputMode="decimal" className={inputCls} value={f.entry} onChange={set("entry")} required />
        </Field>
        <Field label="Exit">
          <input inputMode="decimal" className={inputCls} value={f.exit} onChange={set("exit")} required />
        </Field>
        <Field label="Stop loss" hint="Optional">
          <input inputMode="decimal" className={inputCls} value={f.stop} onChange={set("stop")} />
        </Field>
        <Field label="Take profit" hint="Optional">
          <input inputMode="decimal" className={inputCls} value={f.target} onChange={set("target")} />
        </Field>
        <Field label="Strategy">
          <input
            className={cn(inputCls, "font-sans")}
            list="journal-strategies"
            placeholder="Manual"
            value={f.strategy}
            onChange={set("strategy")}
          />
        </Field>
        <div className="col-span-3 @max-[900px]:col-span-2 @max-[420px]:col-span-1">
          <Field label="Notes">
            <input className={cn(inputCls, "font-sans")} maxLength={500} value={f.note} onChange={set("note")} />
          </Field>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-down m-0 text-[13px]">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium"
        >
          Add to journal
        </button>
        <button type="button" className={btn} onClick={onCancel}>
          Cancel
        </button>
        {preview !== null && Number.isFinite(preview) && (
          <span className="text-muted-foreground text-[13px]">
            P/L{" "}
            <span className={cn("num font-medium", preview > 0 ? "text-up" : preview < 0 && "text-down")}>
              {money(preview)}
            </span>
          </span>
        )}
      </div>
    </form>
  );
}
