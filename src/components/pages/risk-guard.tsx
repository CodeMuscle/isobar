"use client";

import { useState } from "react";
import { Chip, Field, inputCls, Note, Page, PageHeader, PaperNotice, Panel, Toggle } from "@/components/shell/page";
import { botStore, guardStateStore, guardStore, logBot, pushAlert, useAccount } from "@/hooks/use-account";
import { useCalendar } from "@/hooks/use-calendar";
import { useMarketStream } from "@/hooks/market-stream";
import { resetRiskLock } from "@/hooks/use-server-runner";
import { DrawdownPanel } from "./drawdown-panel";
import { executeClose } from "@/hooks/use-trading";
import { deskStore } from "@/hooks/use-desk";
import {
  entryBlock,
  guardChecks,
  LOCKING,
  SESSION_KEYS,
  SESSION_LABEL,
  type Guard,
  DAILY_LOCKS,
  lockKind,
} from "@/lib/account";
import { formatNumber } from "@/lib/format";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { GOOD_PROFIT_R, PAPER_LOTS } from "@/lib/sequence";
import { cn } from "@/lib/utils";

const usd = (v: number) => `$${formatNumber(v, 2)}`;
const btn = "min-h-10 rounded-lg border px-4 text-sm disabled:opacity-40";

export function RiskGuard() {
  const { summary, now } = useAccount();
  const [guard, setGuard] = guardStore.use();
  const [gs, setGs] = guardStateStore.use();
  const [bot] = botStore.use();
  const cal = useCalendar();
  const { instruments } = useMarketStream();
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const checks = guardChecks(summary, guard, gs, instruments.XAUUSD?.spread ?? null, cal.data?.events ?? [], now, usd);
  const block = gs.stopped ? "Automated trading is stopped" : entryBlock(checks, gs);

  const closeAll = () => {
    const open = deskStore.get().open;
    let n = 0;
    let skipped = 0;
    for (const p of open) {
      if (executeClose(p, instruments[p.symbol], "kill")) n++;
      else skipped++;
    }
    pushAlert(
      "dayloss",
      `Emergency close: ${n} position${n === 1 ? "" : "s"} closed${skipped ? `, ${skipped} without a live price left open` : ""}.`,
    );
    if (bot.status === "running") logBot("warn", "Emergency close of all positions");
    setMsg(
      `${n} position${n === 1 ? "" : "s"} closed.${skipped ? ` ${skipped} had no live price and stay open.` : ""}`,
    );
    setConfirm(false);
  };

  return (
    <Page>
      <PageHeader title="Risk guard and kill switch" subtitle="Account protection · paper account" />
      <PaperNotice />
      <section
        className={cn("rounded-xl border px-5 py-4", block ? "border-down/40 bg-down/8" : "border-up/40 bg-up/8")}
      >
        <div className="flex flex-wrap items-center gap-2">
          <b className={cn("text-lg font-semibold", block ? "text-down" : "text-up")}>
            {block ? "New trades blocked" : "Trading allowed"}
          </b>
          <Chip tone={bot.status === "running" ? "up" : bot.status === "paused" ? "amber" : "muted"}>
            Bot {bot.status}
          </Chip>
          {gs.paused && <Chip tone="amber">Entries paused</Chip>}
          {gs.stopped && <Chip tone="down">Automation stopped</Chip>}
        </div>
        <p className="m-0 mt-1 text-[13px]">{block ? `${block}.` : "Every limit passes. New paper trades may open."}</p>
      </section>

      <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-6 @max-[1000px]:grid-cols-1">
        <Panel title="Limits">
          <ul className="m-0 grid list-none grid-cols-2 gap-6 p-0 @max-[640px]:grid-cols-1">
            {checks.map((c) => (
              <li
                key={c.id}
                className={cn("rounded-lg border p-3", !c.ok && "border-down/50", c.ok && c.warn && "border-amber/50")}
              >
                <div className="flex items-center gap-2 text-[13px]">
                  <b className="font-medium">{c.label}</b>
                  <Chip tone={!c.ok ? "down" : c.warn ? "amber" : "up"} className="ml-auto">
                    {!c.ok ? (LOCKING.has(c.id) ? "Locks" : "Blocks") : c.warn ? "Near" : "OK"}
                  </Chip>
                </div>
                <div className="num mt-1 text-sm">{c.value}</div>
                <div className="text-muted-foreground mt-0.5 text-xs">{c.detail}</div>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title="Kill switch">
          <div className="grid gap-3">
            <Toggle
              checked={gs.paused}
              onChange={(v) => setGs((g) => ({ ...g, paused: v }))}
              label="Pause new entries"
            />
            <p className="text-muted-foreground m-0 -mt-2 text-xs">
              Open trades are still managed: stops and targets keep working.
            </p>
            <Toggle
              checked={gs.stopped}
              onChange={(v) => {
                setGs((g) => ({ ...g, stopped: v }));
                if (v && bot.status === "running") {
                  botStore.set((b) => ({ ...b, status: "stopped", since: now }));
                  logBot("warn", "Stopped from the risk guard");
                }
              }}
              label="Stop automated trading"
            />
            {!confirm ? (
              <button
                type="button"
                disabled={summary.openCount === 0}
                onClick={() => setConfirm(true)}
                className={cn(btn, "border-down/50 text-down")}
              >
                Emergency close all positions
              </button>
            ) : (
              <div
                role="alertdialog"
                aria-label="Confirm emergency close"
                className="border-down/50 rounded-lg border p-3"
              >
                <p className="m-0 text-[13px]">
                  Close all {summary.openCount} open position{summary.openCount === 1 ? "" : "s"} at the live price?
                </p>
                <div className="mt-2 flex gap-2">
                  <button
                    type="button"
                    onClick={closeAll}
                    className="bg-down min-h-10 rounded-lg px-4 text-sm font-medium text-white"
                  >
                    Close all
                  </button>
                  <button type="button" onClick={() => setConfirm(false)} className={btn}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {msg && (
              <p role="status" className="m-0 text-[13px]">
                {msg}
              </p>
            )}
            <div className="border-t pt-3">
              <button
                type="button"
                disabled={!gs.lock}
                onClick={async () => {
                  const r = await resetRiskLock();
                  setMsg(
                    r.ok
                      ? "Risk lock reset."
                      : `Reset here, but the server runner didn't get it: ${r.error}. It still holds new entries until it does.`,
                  );
                }}
                className={btn}
              >
                Reset daily risk lock
              </button>
              <p className="text-muted-foreground m-0 mt-2 text-xs">
                {gs.lock
                  ? `Locked ${formatIstDay(gs.lock.at)} at ${formatIstTime(gs.lock.at)} IST: ${gs.lock.reason}. ${
                      DAILY_LOCKS.has(lockKind(gs.lock) ?? "")
                        ? "It clears by itself at 00:00 IST, or reset it here."
                        : "Only a reset here clears it."
                    }`
                  : "No lock is on. When the daily loss, daily drawdown or losing-streak limit is hit, new trades stay blocked until 00:00 IST, when trading resumes by itself. The account drawdown limit stays until you reset here."}
              </p>
            </div>
          </div>
        </Panel>
      </div>

      <DrawdownPanel />
      <GuardSettings guard={guard} onSave={setGuard} />
      <TradeRulesPanel guard={guard} onSave={setGuard} />
    </Page>
  );
}

const FIELDS: {
  k: Exclude<keyof Guard, "newsBlock" | "sessions" | "sequenceRule" | "rules">;
  label: string;
  hint: string;
  int?: boolean;
}[] = [
  { k: "dailyLossPct", label: "Daily loss limit", hint: "% of day start" },
  { k: "maxDailyDDPct", label: "Max daily drawdown", hint: "% from day high" },
  { k: "maxAccountDDPct", label: "Max account drawdown", hint: "% from peak" },
  { k: "maxOpen", label: "Max open positions", hint: "positions", int: true },
  { k: "maxExposurePct", label: "Max risk exposure", hint: "% of equity" },
  { k: "maxConsecLosses", label: "Consecutive losses", hint: "before lock", int: true },
  { k: "spreadLimit", label: "Spread limit", hint: "$ per ounce" },
  { k: "newsBefore", label: "News block before", hint: "minutes", int: true },
  { k: "newsAfter", label: "News block after", hint: "minutes", int: true },
];

function GuardSettings({ guard, onSave }: { guard: Guard; onSave: (g: Guard) => void }) {
  const [d, setD] = useState<Record<string, string> | null>(null);
  const v = d ?? Object.fromEntries(FIELDS.map((f) => [f.k, String(guard[f.k])]));
  const bad = FIELDS.filter((f) => {
    const n = Number(v[f.k]);
    return (
      !Number.isFinite(n) ||
      n < 0 ||
      (f.int && !Number.isInteger(n)) ||
      (n === 0 && !["spreadLimit", "newsBefore", "newsAfter"].includes(f.k))
    );
  });
  return (
    <Panel title="Guard settings">
      <div className="grid grid-cols-3 gap-6 @max-[900px]:grid-cols-2 @max-[420px]:grid-cols-1">
        {FIELDS.map((f) => (
          <Field key={f.k} label={f.label} hint={f.hint}>
            <input
              inputMode="decimal"
              aria-invalid={bad.includes(f)}
              className={cn(inputCls, bad.includes(f) && "border-down")}
              value={v[f.k]}
              onChange={(e) => setD({ ...v, [f.k]: e.target.value })}
            />
          </Field>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4">
        <Toggle
          checked={guard.newsBlock}
          onChange={(b) => onSave({ ...guard, newsBlock: b })}
          label="Block around high-impact US data"
        />
        <Toggle
          checked={guard.sequenceRule}
          onChange={(b) => onSave({ ...guard, sequenceRule: b })}
          label="Trade sequence rule"
        />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-4">
        <span className="text-muted-foreground text-[13px]">Allowed sessions</span>
        {SESSION_KEYS.map((k) => (
          <Toggle
            key={k}
            checked={guard.sessions[k]}
            onChange={(b) => onSave({ ...guard, sessions: { ...guard.sessions, [k]: b } })}
            label={SESSION_LABEL[k]}
          />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!d || bad.length > 0}
          onClick={() => {
            onSave({ ...guard, ...Object.fromEntries(FIELDS.map((f) => [f.k, Number(v[f.k])])) });
            setD(null);
          }}
          className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-40"
        >
          Save limits
        </button>
        {d && (
          <button type="button" onClick={() => setD(null)} className={btn}>
            Cancel
          </button>
        )}
      </div>
      <Note>
        When the daily loss limit, a drawdown limit or the losing-streak limit is hit, the guard locks new trades. The
        lock does not lift when the day changes. The trade sequence rule works per IST day on paper trades, which are
        all {PAPER_LOTS.toFixed(2)} lot: two wins in a row end the day and close anything open once it is{" "}
        {GOOD_PROFIT_R}R in profit; two losses in a row allow one more trade, and when it closes every trade closes; one
        win and one loss allow a third trade whatever the P&amp;L.
      </Note>
    </Panel>
  );
}

/** Per-trade rules: checked in code before every paper order, from any source. */
function TradeRulesPanel({ guard, onSave }: { guard: Guard; onSave: (g: Guard) => void }) {
  const r = guard.rules;
  const [d, setD] = useState<{ minRR: string; maxRiskPct: string } | null>(null);
  const v = d ?? { minRR: String(r.minRR), maxRiskPct: String(r.maxRiskPct) };
  const okNum = (x: string) => x.trim() !== "" && Number.isFinite(Number(x)) && Number(x) >= 0 && Number(x) <= 10;
  const bad = { minRR: !okNum(v.minRR), maxRiskPct: !okNum(v.maxRiskPct) };
  return (
    <Panel title="Trade rules">
      <p className="text-muted-foreground m-0 mb-3 text-[13px]">
        Checked before every paper order, whether you, a strategy, the bot or the AI assistant places it. An order that
        fails is refused and logged with the reason. The assistant can explain a refusal but can&apos;t override it. Set
        a number to 0 to turn that rule off.
      </p>
      <div className="grid grid-cols-3 gap-6 @max-[900px]:grid-cols-2 @max-[420px]:grid-cols-1">
        <Field label="Minimum reward-to-risk" hint="2 means 1:2 · 0 is off">
          <input
            inputMode="decimal"
            aria-invalid={bad.minRR}
            className={cn(inputCls, bad.minRR && "border-down")}
            value={v.minRR}
            onChange={(e) => setD({ ...v, minRR: e.target.value })}
          />
        </Field>
        <Field label="Maximum risk per trade" hint={`% of balance at ${PAPER_LOTS.toFixed(2)} lot · 0 is off`}>
          <input
            inputMode="decimal"
            aria-invalid={bad.maxRiskPct}
            className={cn(inputCls, bad.maxRiskPct && "border-down")}
            value={v.maxRiskPct}
            onChange={(e) => setD({ ...v, maxRiskPct: e.target.value })}
          />
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4">
        <Toggle
          checked={r.requireStop}
          onChange={(b) => onSave({ ...guard, rules: { ...r, requireStop: b } })}
          label="Every entry needs a stop"
        />
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!d || bad.minRR || bad.maxRiskPct}
          onClick={() => {
            onSave({ ...guard, rules: { ...r, minRR: Number(v.minRR), maxRiskPct: Number(v.maxRiskPct) } });
            setD(null);
          }}
          className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-40"
        >
          Save trade rules
        </button>
        {d && (
          <button type="button" onClick={() => setD(null)} className={btn}>
            Cancel
          </button>
        )}
      </div>
      {(bad.minRR || bad.maxRiskPct) && <p className="text-down m-0 mt-2 text-xs">Use a number from 0 to 10.</p>}
    </Panel>
  );
}
