"use client";

import { useMemo, useState } from "react";
import { Chip, Note, Panel, TableWrap, td, th } from "@/components/shell/page";
import { guardStateStore, pushAlert, settingsStore, useAccount } from "@/hooks/use-account";
import { logRunner, runnerStore } from "@/hooks/use-runner";
import { resetRiskLock } from "@/hooks/use-server-runner";
import { drawdownView, RESTART_SIZE, restartPlan } from "@/lib/drawdown";
import { formatNumber } from "@/lib/format";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

/** Below this the breakdown isn't worth the room. */
const SHOW_FROM_PCT = 0.5;

const money = (v: number) => `${v < 0 ? "−" : v > 0 ? "+" : ""}$${formatNumber(Math.abs(v), 2)}`;
const tone = (v: number) => (v < 0 ? "text-down" : v > 0 ? "text-up" : "");
const btn = "min-h-10 rounded-lg border px-4 text-sm disabled:opacity-40";

/**
 * Where the account's drawdown came from, and a cautious restart the owner can apply: a fresh high from today's
 * equity, half size, and the strategies that lost most switched off. Nothing changes until the owner confirms.
 */
export function DrawdownPanel() {
  const { desk, settings, summary, now } = useAccount();
  const [gs] = guardStateStore.use();
  const [runner] = runnerStore.use();
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [pick, setPick] = useState<{ fresh: boolean; half: boolean; off: Record<string, boolean> }>({
    fresh: true,
    half: true,
    off: {},
  });

  const view = useMemo(() => drawdownView(desk.closed, settings, gs, now), [desk.closed, settings, gs, now]);
  const plan = restartPlan(view, settings.sizeFactor, runner.off);
  const drop = summary.peakEquity - summary.equity;
  const pct = summary.peakEquity > 0 ? (drop / summary.peakEquity) * 100 : 0;
  const reduced = settings.sizeFactor !== undefined && settings.sizeFactor < 1;

  if (pct < SHOW_FROM_PCT && !reduced && !msg) return null;

  const offChosen = plan.switchOff.filter((n) => pick.off[n] !== false);
  const changes = [
    pick.fresh && `measure the drawdown from today's equity, $${formatNumber(summary.equity, 2)}`,
    plan.halfSize && pick.half && `trade at half size (${RESTART_SIZE * 100}% of normal) until you change it back`,
    offChosen.length > 0 && `switch off ${offChosen.join(", ")}`,
  ].filter(Boolean) as string[];

  const apply = async () => {
    const t = now;
    if (plan.halfSize && pick.half) settingsStore.set((s) => ({ ...s, sizeFactor: RESTART_SIZE }));
    if (offChosen.length) runnerStore.set((r) => ({ ...r, off: [...new Set([...r.off, ...offChosen])] }));
    let note = "";
    if (pick.fresh) {
      guardStateStore.set((g) => ({ ...g, peakFrom: { at: t, equity: summary.equity }, peak: summary.equity }));
      const r = await resetRiskLock(t);
      if (!r.ok) note = ` The server runner didn't get it yet: ${r.error}.`;
    }
    const text = `Restart plan applied: ${changes.join("; ")}.`;
    logRunner("warn", text);
    pushAlert("manage", text);
    setMsg(text + note);
    setConfirm(false);
  };

  return (
    <Panel title="Where the drawdown came from" id="drawdown">
      <div className="grid gap-5" data-testid="drawdown">
        <p className="m-0 text-sm">
          {pct >= SHOW_FROM_PCT ? (
            <>
              Down <b className="num text-down">{pct.toFixed(2)}%</b> (<span className="num">{money(-drop)}</span>) from
              the high of <b className="num">${formatNumber(summary.peakEquity, 2)}</b>
              {view.peakAt ? ` on ${formatIstDay(view.peakAt)}` : ""}.{" "}
              {view.trades > 0 ? (
                <>
                  Since then {view.trades} trade{view.trades === 1 ? "" : "s"} closed, {view.won} won, for{" "}
                  <span className={cn("num", tone(view.closedPnl))}>{money(view.closedPnl)}</span>
                </>
              ) : (
                "No trade has closed since then"
              )}
              {summary.openCount > 0 && (
                <>
                  ; open trades stand at{" "}
                  <span className={cn("num", tone(summary.floating))}>{money(summary.floating)}</span>
                </>
              )}
              .
            </>
          ) : (
            "The account is at or near its high."
          )}
        </p>

        {view.byStrategy.length > 0 && (
          <TableWrap>
            <table className="num w-full min-w-[480px] border-collapse text-[13px]" data-testid="drawdown-strategies">
              <thead>
                <tr>
                  <th className={th}>Strategy or source</th>
                  <th className={cn(th, "text-right")}>Trades</th>
                  <th className={cn(th, "text-right")}>Won</th>
                  <th className={cn(th, "text-right")}>Net</th>
                  <th className={th}>Share of the losses</th>
                </tr>
              </thead>
              <tbody>
                {view.byStrategy.map((g) => (
                  <tr key={g.name}>
                    <td className={cn(td, "font-sans")}>
                      {g.name}
                      {runner.off.includes(g.name) && <Chip className="ml-2">Off</Chip>}
                    </td>
                    <td className={cn(td, "text-right")}>{g.trades}</td>
                    <td className={cn(td, "text-right")}>{g.won}</td>
                    <td className={cn(td, "text-right", tone(g.pnl))}>{money(g.pnl)}</td>
                    <td className={td}>
                      <div className="flex items-center gap-2">
                        <div className="bg-muted h-2 w-24 overflow-hidden rounded-full" aria-hidden>
                          <div className="bg-down h-full" style={{ width: `${Math.round(g.share * 100)}%` }} />
                        </div>
                        <span>{Math.round(g.share * 100)}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}

        {view.trades > 0 && (
          <div className="grid grid-cols-2 gap-5 @max-[760px]:grid-cols-1">
            <div>
              <h3 className="m-0 mb-2 text-[13px] font-medium">By day (IST)</h3>
              <ul className="m-0 grid list-none gap-1.5 p-0 text-[13px]" data-testid="drawdown-days">
                {view.byDay.slice(-10).map((d) => {
                  const max = Math.max(...view.byDay.map((x) => Math.abs(x.pnl)), 1);
                  return (
                    <li key={d.day} className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-2">
                      <span className="text-muted-foreground">{formatIstDay(d.day)}</span>
                      <div className="bg-muted h-2 overflow-hidden rounded-full" aria-hidden>
                        <div
                          className={cn("h-full", d.pnl < 0 ? "bg-down" : "bg-up")}
                          style={{ width: `${Math.round((Math.abs(d.pnl) / max) * 100)}%` }}
                        />
                      </div>
                      <span className={cn("num", tone(d.pnl))}>
                        {money(d.pnl)} · {d.trades}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div>
              <h3 className="m-0 mb-2 text-[13px] font-medium">Worst trades</h3>
              <ul className="m-0 grid list-none gap-1.5 p-0 text-[13px]" data-testid="drawdown-worst">
                {view.worst.map((w) => (
                  <li key={w.id} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="num text-down">{money(w.pnl)}</span>
                    <span>
                      {w.side > 0 ? "Buy" : "Sell"} · {w.name}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {formatIstDay(w.closedAt)}, {formatIstTime(w.closedAt)}
                    </span>
                  </li>
                ))}
              </ul>
              {view.streak && view.streak.length > 1 && (
                <p className="text-muted-foreground m-0 mt-3 text-xs">
                  Longest losing run: {view.streak.length} trades in a row for{" "}
                  <span className="num text-down">{money(view.streak.pnl)}</span>, {formatIstDay(view.streak.from)}
                  {view.streak.to - view.streak.from > 864e5 ? ` to ${formatIstDay(view.streak.to)}` : ""}.
                </p>
              )}
            </div>
          </div>
        )}

        <section className="rounded-lg border p-4" aria-labelledby="restart-title" data-testid="restart-plan">
          <h3 id="restart-title" className="m-0 text-sm font-medium">
            Cautious restart
          </h3>
          {reduced && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]" data-testid="size-factor">
              <Chip tone="amber">Bots at {Math.round((settings.sizeFactor ?? 1) * 100)}% size</Chip>
              <button
                type="button"
                className={btn}
                onClick={() => {
                  settingsStore.set((s) => ({ ...s, sizeFactor: undefined }));
                  logRunner("info", "Back to full trade size");
                  setMsg("The bots trade at full size again.");
                }}
              >
                Back to full size
              </button>
            </div>
          )}
          {pct >= SHOW_FROM_PCT && (
            <>
              <p className="text-muted-foreground m-0 mt-1 text-[13px]">
                Pick what to change. Open trades stay as they are, and nothing changes until you confirm.
              </p>
              <ul className="m-0 mt-3 grid list-none gap-2 p-0 text-[13px]">
                <li>
                  <label className="flex min-h-6 items-start gap-2">
                    <input
                      type="checkbox"
                      className="accent-primary mt-0.5 size-4 shrink-0"
                      checked={pick.fresh}
                      onChange={(e) => setPick((p) => ({ ...p, fresh: e.target.checked }))}
                    />
                    <span>
                      Measure the drawdown from today&apos;s equity (
                      <span className="num">${formatNumber(summary.equity, 2)}</span>). The account limit then stops
                      holding new trades; it measures afresh from here.
                    </span>
                  </label>
                </li>
                {plan.halfSize && (
                  <li>
                    <label className="flex min-h-6 items-start gap-2">
                      <input
                        type="checkbox"
                        className="accent-primary mt-0.5 size-4 shrink-0"
                        checked={pick.half}
                        onChange={(e) => setPick((p) => ({ ...p, half: e.target.checked }))}
                      />
                      <span>
                        Trade at half size: 0.25 lot instead of 0.5, and half the desk plans&apos; risk. It stays until
                        you change it back here.
                      </span>
                    </label>
                  </li>
                )}
                {plan.switchOff.map((n) => (
                  <li key={n}>
                    <label className="flex min-h-6 items-start gap-2">
                      <input
                        type="checkbox"
                        className="accent-primary mt-0.5 size-4 shrink-0"
                        checked={pick.off[n] !== false}
                        onChange={(e) => setPick((p) => ({ ...p, off: { ...p.off, [n]: e.target.checked } }))}
                      />
                      <span>
                        Switch off {n}: {Math.round((view.byStrategy.find((g) => g.name === n)?.share ?? 0) * 100)}% of
                        the losses since the high.
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              {!confirm ? (
                <button
                  type="button"
                  className={cn(btn, "mt-3")}
                  disabled={changes.length === 0}
                  onClick={() => setConfirm(true)}
                >
                  Review the restart
                </button>
              ) : (
                <div role="alertdialog" aria-label="Confirm the restart" className="mt-3 rounded-lg border p-3">
                  <p className="m-0 text-[13px]">This will {changes.join("; ")}.</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={cn(btn, "bg-primary text-primary-foreground border-transparent")}
                      onClick={() => void apply()}
                      data-testid="restart-apply"
                    >
                      Apply
                    </button>
                    <button type="button" className={btn} onClick={() => setConfirm(false)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
          {msg && (
            <p role="status" className="m-0 mt-3 text-[13px]">
              {msg}
            </p>
          )}
        </section>
        <Note>
          The numbers count trades closed since the balance last set its high, the same ones the account uses. A
          strategy is suggested for switching off when it lost a quarter of the losses or more over three trades or
          more; the strategy review&apos;s verdicts on years of history are the better guide once it has run.
        </Note>
      </div>
    </Panel>
  );
}
