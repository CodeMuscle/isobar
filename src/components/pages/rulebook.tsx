"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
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
  TableWrap,
  td,
  th,
  Toggle,
} from "@/components/shell/page";
import { backtestPick, useRulebook } from "@/hooks/use-rulebook";
import {
  BASE_PARAMS,
  ENTRY_TYPES,
  latest,
  paramsSchema,
  summarize,
  TEXT_FIELDS,
  type EntryType,
  type Params,
  type RuleStrategy,
  type TextKey,
} from "@/lib/rulebook";
import { STRATEGY_NAMES } from "@/lib/strategies";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

const when = (ms: number) => `${formatIstDay(ms)}, ${formatIstTime(ms)}`;
const btn = "min-h-10 rounded-[10px] border px-4 text-sm disabled:opacity-40";

interface Draft {
  name: string;
  description: string;
  params: Params;
  text: Record<string, string>;
  note: string;
}

export function Rulebook() {
  const router = useRouter();
  const [book, setBook, ready] = useRulebook();
  const [sel, setSel] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [view, setView] = useState<number | null>(null);
  const [compare, setCompare] = useState<number | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const s = book.find((x) => x.id === sel) ?? book[0];

  const base = (st: RuleStrategy): Draft => {
    const v = latest(st);
    return { name: st.name, description: st.description, params: v.params, text: v.text, note: "" };
  };
  const d = draft ?? (s ? base(s) : null);
  const dirty = Boolean(draft);
  const valid = d
    ? paramsSchema.safeParse(d.params).success && d.name.trim().length > 0 && d.params.fast < d.params.slow
    : false;

  const pick = (id: string) => {
    setSel(id);
    setDraft(null);
    setView(null);
    setCompare(null);
    setConfirmDel(false);
  };
  const edit = (patch: Partial<Draft>) => d && setDraft({ ...d, ...patch });
  const param = <K extends keyof Params>(k: K, v: Params[K]) =>
    d && setDraft({ ...d, params: { ...d.params, [k]: v } });
  const num = (k: keyof Params) => (e: React.ChangeEvent<HTMLInputElement>) =>
    param(k, Number(e.target.value) as never);

  const save = () => {
    if (!s || !d || !valid) return;
    const v = latest(s).v + 1;
    setBook((b) =>
      (b ?? []).map((x) =>
        x.id === s.id
          ? {
              ...x,
              name: d.name.trim(),
              description: d.description,
              versions: [
                ...x.versions,
                { v, savedAt: Date.now(), note: d.note.trim() || `Version ${v}`, params: d.params, text: d.text },
              ],
            }
          : x,
      ),
    );
    setDraft(null);
  };
  const create = (from?: RuleStrategy) => {
    const id = `s-${Date.now().toString(36)}`;
    const src = from ? latest(from) : null;
    const next: RuleStrategy = {
      id,
      name: from ? `${from.name} copy` : "New strategy",
      description: from?.description ?? "",
      versions: [
        {
          v: 1,
          savedAt: Date.now(),
          note: from ? `Copied from ${from.name} v${src!.v}` : "First version",
          params: src?.params ?? BASE_PARAMS,
          text: src?.text ?? {},
        },
      ],
    };
    setBook((b) => [...(b ?? []), next]);
    pick(id);
  };
  const viewing = s && view !== null ? s.versions.find((v) => v.v === view) : null;
  const comparing = s && compare !== null ? s.versions.find((v) => v.v === compare) : null;

  return (
    <Page>
      <PageHeader title="Strategy rulebook" subtitle="Gold strategies · saved on this device" />
      <div className="border-primary/30 bg-primary/8 rounded-xl border px-4 py-3 text-[13px]">
        <b className="text-primary mr-2 text-xs font-semibold tracking-[0.08em]">ON THIS DEVICE</b>
        <span className="text-muted-foreground">
          Strategies and versions are saved in this browser only. Backtest and replay use the settings here.
        </span>
      </div>
      {!ready ? (
        <Panel>
          <Empty>Loading…</Empty>
        </Panel>
      ) : (
        <div className="grid grid-cols-[280px_minmax(0,1fr)] gap-4 @max-[900px]:grid-cols-1">
          <Panel title="Strategies">
            <ul className="m-0 grid list-none gap-1.5 p-0">
              {book.map((x) => (
                <li key={x.id}>
                  <button
                    type="button"
                    onClick={() => pick(x.id)}
                    aria-current={x.id === s?.id}
                    className={cn(
                      "w-full rounded-[10px] border px-3 py-2 text-left",
                      x.id === s?.id ? "border-primary/50 bg-primary/10" : "hover:bg-muted",
                    )}
                  >
                    <b className="block text-[13px] font-medium">{x.name}</b>
                    <span className="text-muted-foreground text-xs">
                      v{latest(x).v} · saved {formatIstDay(latest(x).savedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => create()} className={btn}>
                New strategy
              </button>
              <button type="button" disabled={!s} onClick={() => s && create(s)} className={btn}>
                Duplicate
              </button>
            </div>
          </Panel>

          {s && d ? (
            <div className="grid min-w-0 gap-4">
              <Panel
                title="Edit strategy"
                right={
                  <Chip tone={dirty ? "amber" : "muted"}>{dirty ? "Unsaved changes" : `Saved as v${latest(s).v}`}</Chip>
                }
              >
                <div className="grid grid-cols-2 gap-3 @max-[640px]:grid-cols-1">
                  <Field label="Name">
                    <input
                      className={cn(inputCls, "font-sans")}
                      maxLength={80}
                      value={d.name}
                      onChange={(e) => edit({ name: e.target.value })}
                    />
                  </Field>
                  <Field label="Description">
                    <input
                      className={cn(inputCls, "font-sans")}
                      value={d.description}
                      onChange={(e) => edit({ description: e.target.value })}
                    />
                  </Field>
                </div>

                <h3 className="text-muted-foreground mt-5 mb-2 text-xs font-medium">Rule summary</h3>
                <RuleTable p={d.params} />

                <h3 className="text-muted-foreground mt-5 mb-2 text-xs font-medium">Rules in your words</h3>
                <div className="grid grid-cols-2 gap-3 @max-[640px]:grid-cols-1">
                  {(Object.keys(TEXT_FIELDS) as TextKey[]).map((k) => (
                    <Field key={k} label={TEXT_FIELDS[k]}>
                      <textarea
                        rows={2}
                        className={cn(inputCls, "h-auto py-2 font-sans")}
                        value={d.text[k] ?? ""}
                        onChange={(e) => edit({ text: { ...d.text, [k]: e.target.value } })}
                      />
                    </Field>
                  ))}
                </div>

                <h3 className="text-muted-foreground mt-5 mb-2 text-xs font-medium">
                  Settings used by backtest and replay
                </h3>
                <div className="grid gap-3">
                  <Seg
                    label="Direction"
                    value={d.params.direction}
                    onChange={(v) => param("direction", v)}
                    options={[
                      { id: "long", label: "Buys only" },
                      { id: "short", label: "Sells only" },
                      { id: "both", label: "Buys and sells" },
                    ]}
                  />
                  <div className="grid grid-cols-3 gap-3 @max-[900px]:grid-cols-2 @max-[420px]:grid-cols-1">
                    <Field label="Entry type">
                      <select
                        className={cn(inputCls, "font-sans")}
                        value={d.params.entry}
                        onChange={(e) => param("entry", e.target.value as EntryType)}
                      >
                        {(Object.keys(ENTRY_TYPES) as EntryType[]).map((k) => (
                          <option key={k} value={k}>
                            {ENTRY_TYPES[k]}
                          </option>
                        ))}
                      </select>
                    </Field>
                    {d.params.entry === "scanner" && (
                      <Field label="Scanner strategy">
                        <select
                          className={cn(inputCls, "font-sans")}
                          value={d.params.scanner}
                          onChange={(e) => param("scanner", e.target.value)}
                        >
                          {STRATEGY_NAMES.map((n) => (
                            <option key={n}>{n}</option>
                          ))}
                        </select>
                      </Field>
                    )}
                    <Field label="Fast EMA">
                      <input type="number" className={inputCls} value={d.params.fast} onChange={num("fast")} />
                    </Field>
                    <Field
                      label="Slow EMA"
                      hint={d.params.fast >= d.params.slow ? "Must be above the fast EMA" : undefined}
                    >
                      <input type="number" className={inputCls} value={d.params.slow} onChange={num("slow")} />
                    </Field>
                    <Field label="RSI level for confirmation">
                      <input type="number" className={inputCls} value={d.params.rsiLevel} onChange={num("rsiLevel")} />
                    </Field>
                    <Field label="Breakout lookback (candles)">
                      <input
                        type="number"
                        className={inputCls}
                        value={d.params.breakoutLookback}
                        onChange={num("breakoutLookback")}
                      />
                    </Field>
                    <Field label="Stop type">
                      <select
                        className={cn(inputCls, "font-sans")}
                        value={d.params.stopType}
                        onChange={(e) => param("stopType", e.target.value as Params["stopType"])}
                      >
                        <option value="structure">Structure-based</option>
                        <option value="atr">ATR multiple</option>
                      </select>
                    </Field>
                    <Field label="Structure lookback (candles)">
                      <input
                        type="number"
                        className={inputCls}
                        value={d.params.structureLookback}
                        onChange={num("structureLookback")}
                      />
                    </Field>
                    <Field label="Stop buffer ($)">
                      <input
                        type="number"
                        step="0.1"
                        className={inputCls}
                        value={d.params.stopBuffer}
                        onChange={num("stopBuffer")}
                      />
                    </Field>
                    <Field label="ATR multiple">
                      <input
                        type="number"
                        step="0.1"
                        className={inputCls}
                        value={d.params.atrMult}
                        onChange={num("atrMult")}
                      />
                    </Field>
                    <Field label="Target R:R (1:x)">
                      <input
                        type="number"
                        step="0.1"
                        className={inputCls}
                        value={d.params.targetRR}
                        onChange={num("targetRR")}
                      />
                    </Field>
                    <Field label="Risk per trade (%)">
                      <input
                        type="number"
                        step="0.1"
                        className={inputCls}
                        value={d.params.riskPct}
                        onChange={num("riskPct")}
                      />
                    </Field>
                    <Field label="Max trades a day">
                      <input
                        type="number"
                        className={inputCls}
                        value={d.params.maxPerDay}
                        onChange={num("maxPerDay")}
                      />
                    </Field>
                    <Field label="Time exit after candles" hint="0 = off">
                      <input type="number" className={inputCls} value={d.params.timeExit} onChange={num("timeExit")} />
                    </Field>
                    <Field label="News window (minutes)">
                      <input
                        type="number"
                        className={inputCls}
                        value={d.params.newsWindow}
                        onChange={num("newsWindow")}
                      />
                    </Field>
                  </div>
                  <div className="flex flex-wrap gap-x-4">
                    <Toggle
                      checked={d.params.useTrend}
                      onChange={(v) => param("useTrend", v)}
                      label="Use trend filter"
                    />
                    <Toggle checked={d.params.useRsi} onChange={(v) => param("useRsi", v)} label="RSI confirmation" />
                    <Toggle
                      checked={d.params.exitOnCross}
                      onChange={(v) => param("exitOnCross", v)}
                      label="Also exit on EMA cross against"
                    />
                    <Toggle
                      checked={d.params.newsFilter}
                      onChange={(v) => param("newsFilter", v)}
                      label="News filter"
                    />
                  </div>
                  <div className="flex flex-wrap gap-x-4">
                    <Toggle
                      checked={d.params.sessions.asian}
                      onChange={(v) => param("sessions", { ...d.params.sessions, asian: v })}
                      label="Asian session"
                    />
                    <Toggle
                      checked={d.params.sessions.london}
                      onChange={(v) => param("sessions", { ...d.params.sessions, london: v })}
                      label="London session"
                    />
                    <Toggle
                      checked={d.params.sessions.newyork}
                      onChange={(v) => param("sessions", { ...d.params.sessions, newyork: v })}
                      label="New York session"
                    />
                  </div>
                </div>

                <div className="mt-4 grid gap-3">
                  <Field label="Version note">
                    <input
                      className={cn(inputCls, "font-sans")}
                      placeholder="What changed and why"
                      value={d.note}
                      onChange={(e) => edit({ note: e.target.value })}
                    />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!dirty || !valid}
                      onClick={save}
                      className="bg-primary text-primary-foreground min-h-10 rounded-[10px] px-4 text-sm font-medium disabled:opacity-40"
                    >
                      Save as v{latest(s).v + 1}
                    </button>
                    <button type="button" disabled={!dirty} onClick={() => setDraft(null)} className={btn}>
                      Discard changes
                    </button>
                    <button
                      type="button"
                      disabled={dirty}
                      onClick={() => {
                        backtestPick.set({ id: s.id, v: latest(s).v });
                        router.push("/backtest");
                      }}
                      className={btn}
                    >
                      Backtest this strategy
                    </button>
                    {!confirmDel ? (
                      <button type="button" onClick={() => setConfirmDel(true)} className={cn(btn, "text-down")}>
                        Delete strategy
                      </button>
                    ) : (
                      <span className="flex flex-wrap items-center gap-2 text-[13px]">
                        Delete {s.name} and its {s.versions.length} version{s.versions.length === 1 ? "" : "s"}?
                        <button
                          type="button"
                          onClick={() => {
                            setBook((b) => (b ?? []).filter((x) => x.id !== s.id));
                            pick(book.find((x) => x.id !== s.id)?.id ?? "");
                          }}
                          className="bg-down min-h-10 rounded-[10px] px-4 text-sm font-medium text-white"
                        >
                          Delete
                        </button>
                        <button type="button" onClick={() => setConfirmDel(false)} className={btn}>
                          Keep
                        </button>
                      </span>
                    )}
                  </div>
                  {!valid && (
                    <p className="text-down m-0 text-xs">
                      Check the settings: a name is needed, the slow EMA must be above the fast one, and numbers must be
                      in range.
                    </p>
                  )}
                </div>
              </Panel>

              <Panel title="Version history">
                <TableWrap>
                  <table className="w-full border-collapse text-[13px]">
                    <thead>
                      <tr>
                        <th className={th}>Version</th>
                        <th className={th}>Saved</th>
                        <th className={th}>Note</th>
                        <th className={th} />
                      </tr>
                    </thead>
                    <tbody>
                      {[...s.versions].reverse().map((v, i) => (
                        <tr key={v.v}>
                          <td className={cn(td, "whitespace-nowrap")}>
                            v{v.v}
                            {i === 0 && " (latest)"}
                          </td>
                          <td className={cn(td, "whitespace-nowrap")}>{when(v.savedAt)}</td>
                          <td className={td}>{v.note}</td>
                          <td className={cn(td, "whitespace-nowrap")}>
                            <div className="flex gap-3 text-xs">
                              <button
                                type="button"
                                className="text-primary min-h-9 hover:underline"
                                onClick={() => setView(view === v.v ? null : v.v)}
                              >
                                {view === v.v ? "Hide" : "View"}
                              </button>
                              {i === 0 && s.versions.length > 1 && (
                                <button
                                  type="button"
                                  className="text-primary min-h-9 hover:underline"
                                  onClick={() =>
                                    setCompare(compare === null ? s.versions[s.versions.length - 2].v : null)
                                  }
                                >
                                  {compare === null
                                    ? `Compare with v${s.versions[s.versions.length - 2].v}`
                                    : "Hide comparison"}
                                </button>
                              )}
                              {i > 0 && (
                                <button
                                  type="button"
                                  className="text-primary min-h-9 hover:underline"
                                  onClick={() =>
                                    setDraft({
                                      name: s.name,
                                      description: s.description,
                                      params: v.params,
                                      text: v.text,
                                      note: `Restored v${v.v}`,
                                    })
                                  }
                                >
                                  Restore
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
                {viewing && (
                  <div className="mt-3">
                    <h4 className="text-muted-foreground m-0 mb-2 text-xs font-medium">v{viewing.v} settings</h4>
                    <RuleTable p={viewing.params} />
                  </div>
                )}
                {comparing && <Compare a={comparing.params} b={latest(s).params} av={comparing.v} bv={latest(s).v} />}
                <Note>Restore loads an older version into the editor; save it to make it the latest.</Note>
              </Panel>
            </div>
          ) : (
            <Panel>
              <Empty>No strategies. Create one to start.</Empty>
            </Panel>
          )}
        </div>
      )}
    </Page>
  );
}

export function RuleTable({ p }: { p: Params }) {
  return (
    <TableWrap>
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr>
            <th className={th}>Condition</th>
            <th className={th}>Rule</th>
          </tr>
        </thead>
        <tbody>
          {summarize(p).map(([k, v]) => (
            <tr key={k}>
              <td className={cn(td, "text-muted-foreground whitespace-nowrap")}>{k}</td>
              <td className={td}>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

function Compare({ a, b, av, bv }: { a: Params; b: Params; av: number; bv: number }) {
  const ra = summarize(a);
  const rb = Object.fromEntries(summarize(b));
  return (
    <div className="mt-3">
      <h4 className="text-muted-foreground m-0 mb-2 text-xs font-medium">
        v{av} against v{bv}
      </h4>
      <TableWrap>
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr>
              <th className={th}>Condition</th>
              <th className={th}>v{av}</th>
              <th className={th}>v{bv}</th>
            </tr>
          </thead>
          <tbody>
            {ra.map(([k, v]) => (
              <tr key={k} className={cn(v !== rb[k] && "bg-amber/8")}>
                <td className={cn(td, "text-muted-foreground whitespace-nowrap")}>{k}</td>
                <td className={td}>{v}</td>
                <td className={cn(td, v !== rb[k] && "font-medium")}>{rb[k]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </div>
  );
}
