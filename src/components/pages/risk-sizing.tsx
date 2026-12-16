"use client";

import { useState } from "react";
import {
  Field,
  inputCls,
  Note,
  Page,
  PageHeader,
  PaperNotice,
  Panel,
  Seg,
  Stat,
  StatGrid,
} from "@/components/shell/page";
import { guardStateStore, guardStore, settingsStore, useAccount } from "@/hooks/use-account";
import { useCalendar } from "@/hooks/use-calendar";
import { useHistory, useLive } from "@/hooks/use-history";
import { executeOpen } from "@/hooks/use-trading";
import { entryBlock, guardChecks, type Settings } from "@/lib/account";
import { formatNumber, signed } from "@/lib/format";
import { instrumentMeta } from "@/lib/instruments";
import { lastFinite } from "@/lib/analysis";
import { atr } from "@/lib/strategies/indicators";
import type { InstrumentId } from "@/lib/types";
import { PAPER_LOTS, sequenceState } from "@/lib/sequence";
import { cn } from "@/lib/utils";

const usd = (v: number) => `$${formatNumber(v, 2)}`;
const MAX_LOTS = 50;

export function RiskSizing() {
  const { summary, settings, now, desk } = useAccount();
  const [, setSettings] = settingsStore.use();
  const [guard] = guardStore.use();
  const [gs] = guardStateStore.use();
  const cal = useCalendar();
  // Gold only, like the rest of the app below the price cards.
  const sym: InstrumentId = "XAUUSD";
  const live = useLive(sym);
  const d1 = useHistory(sym, "1d", false);
  const meta = instrumentMeta(sym);
  const [side, setSide] = useState<1 | -1>(1);
  const [form, setForm] = useState<{ entry: string; stop: string; risk: string; rr: string } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const dAtr = d1.candles.length > 15 ? lastFinite(atr(d1.candles, 14)) : NaN;
  const px = live.price;
  const suggestStop = (e: number) => (Number.isFinite(dAtr) ? e - side * dAtr * 0.4 : null);
  const defaults = () => {
    const s = px !== null ? suggestStop(px) : null;
    return {
      entry: px !== null ? px.toFixed(meta.decimals) : "",
      stop: s !== null ? s.toFixed(meta.decimals) : "",
      risk: String(settings.riskPct),
      rr: String(settings.targetRR),
    };
  };
  const f = form ?? defaults();
  const n = (s: string) => Number(s.replace(/,/g, ""));
  const entry = n(f.entry),
    stop = n(f.stop),
    riskPct = n(f.risk),
    rr = n(f.rr);
  const okNums = [entry, stop, riskPct, rr].every((v) => Number.isFinite(v) && v > 0);
  const dist = okNums ? Math.abs(entry - stop) : 0;
  const riskUsd = (summary.equity * riskPct) / 100;
  const perLot = dist * meta.lotMultiplier;
  const exact = perLot > 0 ? riskUsd / perLot : 0;
  const lots = Math.min(MAX_LOTS, Math.floor(exact * 100) / 100);
  const loss = lots * perLot;
  const paperLoss = PAPER_LOTS * perLot;
  const seq = sequenceState(desk, now);
  const target = entry + side * dist * rr;
  const profit = loss * rr;
  const spread = live.snap?.spread ?? null;
  const checks = guardChecks(summary, guard, gs, sym === "XAUUSD" ? spread : null, cal.data?.events ?? [], now, usd);
  const block = gs.stopped ? "Automated trading is stopped" : entryBlock(checks, gs);

  const rules: { ok: boolean; text: string }[] = okNums
    ? [
        {
          ok: side === 1 ? stop < entry : stop > entry,
          text: side === 1 ? "Stop-loss is below entry for a buy" : "Stop-loss is above entry for a sell",
        },
        {
          ok: lots >= 0.01,
          text:
            lots >= 0.01
              ? "Lot size is at least the 0.01 minimum"
              : "Risk is too small for the 0.01 minimum lot at this stop",
        },
        { ok: exact <= MAX_LOTS, text: `Lot size is within the ${MAX_LOTS} lot maximum` },
        {
          ok: riskPct <= settings.riskPct,
          text: `Risk ${riskPct}% is ${riskPct <= settings.riskPct ? "within" : "above"} your ${settings.riskPct}% per trade`,
        },
        {
          ok: rr >= settings.targetRR,
          text: `Target 1:${rr} ${rr >= settings.targetRR ? "meets" : "is below"} your 1:${settings.targetRR} setting`,
        },
        {
          ok: summary.tradesToday < settings.maxTrades,
          text: `Trades today ${summary.tradesToday} of ${settings.maxTrades}`,
        },
        ...(Number.isFinite(dAtr)
          ? [
              {
                ok: dist >= dAtr * 0.15,
                text: `Stop is ${(dist / dAtr).toFixed(2)} daily ATR${dist >= dAtr * 0.15 ? ", wide enough to avoid noise" : ", likely inside normal noise"}`,
              },
            ]
          : []),
        ...(spread !== null && dist > 0
          ? [
              {
                ok: spread / dist <= 0.1,
                text: `Spread ${spread.toFixed(2)} is ${((spread / dist) * 100).toFixed(1)}% of the stop distance`,
              },
            ]
          : []),
        ...(guard.sequenceRule
          ? [
              {
                ok: seq.allowNew,
                text: seq.allowNew
                  ? `Trade sequence rule: ${seq.detail}`
                  : `Trade sequence rule blocks this: ${seq.detail}`,
              },
            ]
          : []),
        { ok: !block, text: block ? `Risk guard blocks entries: ${block}` : "Risk guard allows new entries" },
      ]
    : [];
  const valid = rules.length > 0 && rules.every((r) => r.ok);
  const setF = (k: keyof typeof f, v: string) => {
    setForm({ ...f, [k]: v });
    setMsg(null);
  };

  const open = () => {
    const r = executeOpen(
      { symbol: sym, side, stop, target, origin: "sizing", requested: entry },
      live.snap,
      live.state,
    );
    setMsg(
      r.ok
        ? {
            ok: true,
            text: `Opened ${side === 1 ? "BUY" : "SELL"} ${PAPER_LOTS.toFixed(2)} ${sym} at ${formatNumber(r.position.entry, meta.decimals)}. Manage it in Open positions.`,
          }
        : { ok: false, text: r.error },
    );
  };

  return (
    <Page>
      <PageHeader title="Risk and position sizing" subtitle="XAUUSD lot size calculator · paper account" />
      <PaperNotice />
      <StatGrid>
        <Stat
          label="Balance"
          value={usd(summary.balance)}
          sub={`Paper account, started at ${usd(settings.startBalance)}`}
        />
        <Stat label="Equity" value={usd(summary.equity)} sub={`Floating ${signed(summary.floating, 2, "$")}`} />
        <Stat
          label="Risk percentage"
          value={`${settings.riskPct}%`}
          sub={`${usd((summary.equity * settings.riskPct) / 100)} at risk per trade`}
        />
        <Stat
          label="Trades today"
          value={`${summary.tradesToday} of ${settings.maxTrades}`}
          tone={summary.tradesToday >= settings.maxTrades ? "down" : undefined}
          sub={`${Math.max(0, settings.maxTrades - summary.tradesToday)} left today`}
        />
      </StatGrid>

      <div className="grid grid-cols-2 gap-6 @max-[900px]:grid-cols-1">
        <Panel title="Trade details">
          <div className="flex flex-wrap gap-2">
            <Seg
              label="Side"
              value={side === 1 ? "buy" : "sell"}
              onChange={(v) => {
                setSide(v === "buy" ? 1 : -1);
                setForm(null);
                setMsg(null);
              }}
              options={[
                { id: "buy", label: "Buy" },
                { id: "sell", label: "Sell" },
              ]}
            />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-6 @max-[420px]:grid-cols-1">
            <Field
              label="Entry price"
              hint={px !== null ? `Price now ${formatNumber(px, meta.decimals)}` : "No live price"}
            >
              <input
                inputMode="decimal"
                className={inputCls}
                value={f.entry}
                onChange={(e) => setF("entry", e.target.value)}
              />
            </Field>
            <Field
              label="Stop-loss price"
              hint={
                Number.isFinite(dAtr)
                  ? `Suggested 0.4 daily ATR away (${formatNumber(dAtr * 0.4, meta.decimals)})`
                  : undefined
              }
            >
              <input
                inputMode="decimal"
                className={inputCls}
                value={f.stop}
                onChange={(e) => setF("stop", e.target.value)}
              />
            </Field>
            <Field label="Risk per trade" hint="Percent of equity">
              <input
                inputMode="decimal"
                className={inputCls}
                value={f.risk}
                onChange={(e) => setF("risk", e.target.value)}
              />
            </Field>
            <Field label="Target R:R" hint="Reward for each 1 of risk">
              <input
                inputMode="decimal"
                className={inputCls}
                value={f.rr}
                onChange={(e) => setF("rr", e.target.value)}
              />
            </Field>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={px === null}
              onClick={() => {
                const s = px !== null ? suggestStop(px) : null;
                setForm({
                  ...f,
                  entry: px!.toFixed(meta.decimals),
                  stop: s !== null ? s.toFixed(meta.decimals) : f.stop,
                });
              }}
              className="min-h-10 rounded-lg border px-4 text-sm disabled:opacity-40"
            >
              Use price now
            </button>
            <button type="button" onClick={() => setForm(null)} className="min-h-10 rounded-lg border px-4 text-sm">
              Reset to my settings
            </button>
          </div>
        </Panel>
        <Panel title="Result">
          <dl className="num m-0 grid grid-cols-3 gap-x-3 gap-y-4 text-xs @max-[480px]:grid-cols-2">
            {(
              [
                ["Lot size", okNums ? lots.toFixed(2) : "—", okNums ? `Exact ${exact.toFixed(3)} rounded down` : ""],
                ["Risk amount", okNums ? usd(riskUsd) : "—", `${riskPct || 0}% of ${usd(summary.equity)}`],
                ["Stop distance", okNums ? formatNumber(dist, meta.decimals) : "—", meta.lotLabel + " a lot"],
                ["Value per point", usd(meta.lotMultiplier), "Per lot"],
                ["Potential loss", okNums ? usd(loss) : "—", "If the stop is hit"],
                [
                  "Potential profit",
                  okNums ? usd(profit) : "—",
                  okNums ? `At ${formatNumber(target, meta.decimals)}` : "",
                ],
              ] as const
            ).map(([k, v, s]) => (
              <div key={k}>
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="m-0 mt-0.5 text-lg">{v}</dd>
                <dd className="text-muted-foreground m-0">{s}</dd>
              </div>
            ))}
          </dl>
          <div className={cn("mt-4 rounded-lg border p-3", valid ? "border-up/40" : "border-down/40")}>
            <b className={cn("text-[13px] font-semibold", valid ? "text-up" : "text-down")}>
              {!okNums ? "Fill in every field" : valid ? `Valid: ${lots.toFixed(2)} lot` : "Check the items marked ✕"}
            </b>
            <ul className="m-0 mt-2 grid gap-1 p-0 text-xs">
              {rules.map((r) => (
                <li key={r.text} className="flex list-none gap-1.5">
                  <span className={`shrink-0 ${r.ok ? "text-up" : "text-down"}`}>{r.ok ? "✓" : "✕"}</span>
                  {r.text}
                </li>
              ))}
            </ul>
          </div>
          {okNums && (
            <p className="m-0 mt-3 text-[13px]" data-testid="paper-lots">
              Paper trades are a fixed <b className="num">{PAPER_LOTS.toFixed(2)} lot</b>. At this stop that risks{" "}
              <b className={cn("num", paperLoss > riskUsd ? "text-down" : "text-up")}>{usd(paperLoss)}</b> (
              {summary.equity > 0 ? ((paperLoss / summary.equity) * 100).toFixed(2) : "0"}% of equity)
              {paperLoss > riskUsd ? ", more than your risk setting: widen the trade only if you accept that." : "."}
            </p>
          )}
          <button
            type="button"
            disabled={!okNums || px === null}
            onClick={open}
            className="bg-primary text-primary-foreground mt-3 min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-40"
          >
            Open {PAPER_LOTS.toFixed(2)} lot paper trade at price now
          </button>
          {msg && (
            <p role="status" className={cn("m-0 mt-2 text-[13px]", msg.ok ? "text-up" : "text-down")}>
              {msg.text}
            </p>
          )}
          <Note>The fill uses the live price, so the real entry may differ a little from the entry above.</Note>
        </Panel>
      </div>
      <SettingsPanel settings={settings} onSave={(s) => setSettings(s)} />
    </Page>
  );
}

function SettingsPanel({ settings, onSave }: { settings: Settings; onSave: (s: Settings) => void }) {
  const [d, setD] = useState<Record<"startBalance" | "riskPct" | "targetRR" | "maxTrades", string> | null>(null);
  const v = d ?? {
    startBalance: String(settings.startBalance),
    riskPct: String(settings.riskPct),
    targetRR: String(settings.targetRR),
    maxTrades: String(settings.maxTrades),
  };
  const parsed = {
    startBalance: Number(v.startBalance),
    riskPct: Number(v.riskPct),
    targetRR: Number(v.targetRR),
    maxTrades: Number(v.maxTrades),
  };
  const ok =
    parsed.startBalance > 0 &&
    parsed.riskPct > 0 &&
    parsed.riskPct <= 10 &&
    parsed.targetRR > 0 &&
    parsed.targetRR <= 20 &&
    Number.isInteger(parsed.maxTrades) &&
    parsed.maxTrades > 0 &&
    parsed.maxTrades <= 50;
  return (
    <Panel title="Account and strategy settings">
      <div className="grid grid-cols-4 gap-6 @max-[900px]:grid-cols-2 @max-[420px]:grid-cols-1">
        <Field label="Starting balance ($)" hint="Changing it resets nothing; P/L adds to it">
          <input
            inputMode="decimal"
            className={inputCls}
            value={v.startBalance}
            onChange={(e) => setD({ ...v, startBalance: e.target.value })}
          />
        </Field>
        <Field label="Risk per trade (%)" hint="Up to 10">
          <input
            inputMode="decimal"
            className={inputCls}
            value={v.riskPct}
            onChange={(e) => setD({ ...v, riskPct: e.target.value })}
          />
        </Field>
        <Field label="Target R:R (1 : x)" hint="Used when a setup has no target">
          <input
            inputMode="decimal"
            className={inputCls}
            value={v.targetRR}
            onChange={(e) => setD({ ...v, targetRR: e.target.value })}
          />
        </Field>
        <Field label="Maximum trades per day" hint="Whole number, 1 to 50">
          <input
            inputMode="numeric"
            className={inputCls}
            value={v.maxTrades}
            onChange={(e) => setD({ ...v, maxTrades: e.target.value })}
          />
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!ok || !d}
          onClick={() => {
            onSave({ ...settings, ...parsed });
            setD(null);
          }}
          className="bg-primary text-primary-foreground min-h-10 rounded-lg px-4 text-sm font-medium disabled:opacity-40"
        >
          Save settings
        </button>
        {d && (
          <button type="button" onClick={() => setD(null)} className="min-h-10 rounded-lg border px-4 text-sm">
            Cancel
          </button>
        )}
      </div>
      {!ok && (
        <p className="text-down m-0 mt-2 text-xs">
          Check the values: risk up to 10%, R:R up to 20, trades a whole number up to 50.
        </p>
      )}
      <Note>The bot, the signals page and this calculator all use these settings. They stay on this device.</Note>
    </Panel>
  );
}
