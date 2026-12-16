"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Chip,
  Empty,
  ErrorNote,
  Field,
  inputCls,
  Loading,
  Note,
  Page,
  PageHeader,
  Panel,
  PaperNotice,
} from "@/components/shell/page";
import { useMarketStream } from "@/hooks/market-stream";
import { addPriceAlert, alertsStore, guardStateStore, priceAlertsStore, removePriceAlert } from "@/hooks/use-account";
import {
  agentStore,
  appendChat,
  buildContext,
  historyFor,
  updateCard,
  type Card,
  type ChatItem,
} from "@/hooks/use-agent";
import { deskStore } from "@/hooks/use-desk";
import { errorOf, ownerFetch, useOwnerKey, writeOwnerKey } from "@/hooks/use-owner";
import { executeClose, executeOpen } from "@/hooks/use-trading";
import { AGENT_MAX_CHARS, TOOL_LABELS, type AgentReply } from "@/lib/agent";
import { effectiveState, isUsable } from "@/lib/freshness";
import { formatNumber } from "@/lib/format";
import { instrumentMeta } from "@/lib/instruments";
import { PAPER_LOTS } from "@/lib/sequence";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

const PROMPTS = [
  "What is gold doing right now, and what are the key levels?",
  "Any high-impact news in the next 24 hours I should plan around?",
  "Is there a setup worth taking on the 15m? Suggest a trade with a stop.",
  "Review my paper trades and coach me on what to change.",
  "Set an alert for gold breaking above today's high.",
];

const primary =
  "bg-primary text-primary-foreground inline-flex min-h-10 items-center justify-center rounded-lg px-4 text-sm font-medium disabled:opacity-40";
const secondary = "inline-flex min-h-10 items-center justify-center rounded-lg border px-4 text-sm disabled:opacity-40";

export function Agent() {
  const key = useOwnerKey();
  const [providers, setProviders] = useState<string[] | null>(null);
  const [statusErr, setStatusErr] = useState(false);
  useEffect(() => {
    fetch("/api/agent", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { providers: string[] }) => setProviders(j.providers))
      .catch(() => setStatusErr(true));
  }, []);

  return (
    <Page>
      <PageHeader
        title="AI agent"
        subtitle="Ask about the market, plan trades, set alerts, review your results"
        chip={
          providers && providers.length ? (
            <Chip tone="blue">{providers.length > 1 ? `${providers.length} providers` : providers[0]}</Chip>
          ) : undefined
        }
      />
      <PaperNotice>
        The agent reads live prices, the gold analysis, the calendar, news, the scanner and this browser&apos;s paper
        account. It can only suggest trades and alerts: nothing happens until you confirm the card.
      </PaperNotice>
      {statusErr ? (
        <ErrorNote action={<RetryButton />}>Can&apos;t reach the app server to check the agent.</ErrorNote>
      ) : providers === null ? (
        <Loading label="Checking the agent…" rows={2} />
      ) : !providers.length ? (
        <Panel title="Not set up yet">
          <p className="m-0 text-[13px]">
            The agent needs one AI key on the server: GROQ_API_KEY or GEMINI_API_KEY (both have free tiers) or
            ANTHROPIC_API_KEY. Add it in Vercel → Settings → Environment Variables and redeploy. The README has the
            steps.
          </p>
        </Panel>
      ) : !key ? (
        <PassphraseGate />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-6 @max-[1100px]:grid-cols-1">
          <Chat ownerKey={key} />
          <div className="grid gap-6 @max-[1100px]:grid-cols-2 @max-[720px]:grid-cols-1">
            <PriceAlerts />
            <AboutPanel />
          </div>
        </div>
      )}
    </Page>
  );
}

function RetryButton() {
  return (
    <button type="button" className="min-h-9 text-xs underline" onClick={() => location.reload()}>
      Try again
    </button>
  );
}

function PassphraseGate() {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Panel title="Owner passphrase" className="max-w-xl">
      <p className="text-muted-foreground m-0 text-[13px]">
        The agent reads your paper account and uses the server&apos;s AI key, so only the owner can use it. Enter the
        ISOBAR_PASSPHRASE once; it stays in this browser.
      </p>
      <form
        className="mt-3 grid gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!draft) return;
          setBusy(true);
          setErr(null);
          try {
            const res = await ownerFetch("/api/owner", {}, draft);
            if (res.ok) writeOwnerKey(draft);
            else setErr(await errorOf(res));
          } catch {
            setErr("Can't reach the app server");
          }
          setBusy(false);
        }}
      >
        <Field label="Passphrase" hint="Ten wrong tries lock it for 10 minutes.">
          <input
            type="password"
            autoComplete="current-password"
            className={inputCls}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
        </Field>
        <button type="submit" className={primary} disabled={!draft || busy}>
          {busy ? "Checking…" : "Check and save"}
        </button>
      </form>
      {err && <ErrorNote>{err}</ErrorNote>}
    </Panel>
  );
}

function Chat({ ownerKey }: { ownerKey: string }) {
  const [chat] = agentStore.use();
  const stream = useMarketStream();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.items.length, busy]);

  const send = async (text: string) => {
    const content = text.trim().slice(0, AGENT_MAX_CHARS);
    if (!content || busy) return;
    setDraft("");
    setError(null);
    appendChat({ role: "user", content });
    setBusy(true);
    try {
      const res = await ownerFetch(
        "/api/agent",
        {
          method: "POST",
          body: JSON.stringify({
            messages: historyFor(agentStore.get().items),
            context: buildContext(stream.instruments),
          }),
        },
        ownerKey,
      );
      if (!res.ok) {
        setError(
          res.status === 401 ? "The saved passphrase was refused. Forget it and enter it again." : await errorOf(res),
        );
      } else {
        const r = (await res.json()) as AgentReply;
        appendChat({
          role: "assistant",
          content: r.reply,
          tools: r.tools,
          model: r.model,
          cards: r.proposals.map((p) => ({ ...p, status: "pending" as const })),
        });
      }
    } catch {
      setError("Can't reach the app server. Check your connection and try again.");
    }
    setBusy(false);
  };

  return (
    <section className="bg-card shadow-card flex min-w-0 flex-col rounded-xl border">
      <div className="flex flex-wrap items-center gap-2 border-b px-6 py-3.5 @max-[640px]:px-4">
        <h2 className="text-soft-foreground m-0 text-sm font-medium">Conversation</h2>
        {chat.items.length > 0 && (
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground ml-auto min-h-9 rounded-lg px-2 text-xs"
            onClick={() => {
              if (confirm("Clear the conversation in this browser?")) agentStore.set({ items: [] });
            }}
          >
            Clear
          </button>
        )}
      </div>
      <div
        ref={listRef}
        className="grid h-[min(64dvh,680px)] min-h-[360px] content-start gap-5 overflow-y-auto px-6 py-5 @max-[640px]:h-[58dvh] @max-[640px]:px-4"
        aria-live="polite"
      >
        {chat.items.length === 0 && !busy ? (
          <div className="grid content-start gap-3">
            <Empty>Ask anything about gold and your paper account. Try one of these:</Empty>
            <div className="flex flex-wrap justify-center gap-2">
              {PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => void send(p)}
                  className="bg-muted hover:bg-accent min-h-10 max-w-full rounded-lg border px-3 py-2 text-left text-[13px] text-pretty"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        ) : (
          chat.items.map((m) => <Message key={m.id} m={m} />)
        )}
        {busy && <Loading label="The agent is reading the market…" rows={3} className="max-w-md" />}
      </div>
      {error && (
        <div className="px-6 @max-[640px]:px-4">
          <ErrorNote
            action={
              /refused/.test(error) ? (
                <button type="button" className="min-h-9 text-xs underline" onClick={() => writeOwnerKey("")}>
                  Forget passphrase
                </button>
              ) : undefined
            }
          >
            {error}
          </ErrorNote>
        </div>
      )}
      <form
        className="flex items-end gap-2 border-t px-6 py-4 @max-[640px]:px-4"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <label className="sr-only" htmlFor="agent-input">
          Message the agent
        </label>
        <textarea
          id="agent-input"
          rows={2}
          maxLength={AGENT_MAX_CHARS}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(draft);
            }
          }}
          placeholder="Ask about gold, a trade idea, an alert, or your results…"
          className="bg-background focus-visible:border-ring min-h-11 flex-1 resize-none rounded-lg border px-3 py-2.5 text-sm outline-none"
        />
        <button type="submit" className={primary} disabled={busy || !draft.trim()}>
          Send
        </button>
      </form>
    </section>
  );
}

function Message({ m }: { m: ChatItem }) {
  if (m.role === "user")
    return (
      <div className="bg-primary/12 ml-auto max-w-[min(85%,560px)] rounded-lg px-3.5 py-2.5 text-sm text-pretty whitespace-pre-wrap">
        {m.content}
      </div>
    );
  const tools = [...new Set(m.tools ?? [])];
  return (
    <div className="grid max-w-[min(100%,720px)] gap-2.5">
      <div className="grid gap-2 text-sm leading-relaxed text-pretty">
        <Rich text={m.content} />
      </div>
      {m.cards?.map((c) => (
        <ProposalCard key={c.id} card={c} messageId={m.id} />
      ))}
      <div className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
        {tools.map((t) => (
          <Chip key={t}>{TOOL_LABELS[t] ?? t}</Chip>
        ))}
        <span className="num">{formatIstTime(m.time)} IST</span>
        {m.model && <span className="truncate">· {m.model}</span>}
      </div>
    </div>
  );
}

/** Bold, paragraphs and simple lists from the model's reply, as React text (never HTML). */
function Rich({ text }: { text: string }) {
  const inline = (s: string) =>
    s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith("**") && part.endsWith("**") ? (
        <strong key={i} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      ) : (
        <Fragment key={i}>{part}</Fragment>
      ),
    );
  const blocks = text.replace(/\r/g, "").split(/\n{2,}/);
  return (
    <>
      {blocks.map((b, i) => {
        const lines = b.split("\n").filter((l) => l.trim());
        const bullets = lines.length > 0 && lines.every((l) => /^\s*([-*•]|\d+[.)])\s+/.test(l));
        if (bullets) {
          const ordered = /^\s*\d/.test(lines[0]);
          const items = lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ""))}</li>);
          return ordered ? (
            <ol key={i} className="m-0 grid list-decimal gap-1 pl-5">
              {items}
            </ol>
          ) : (
            <ul key={i} className="m-0 grid list-disc gap-1 pl-5">
              {items}
            </ul>
          );
        }
        return (
          <p key={i} className="m-0 whitespace-pre-wrap">
            {inline(lines.join("\n").replace(/^#+\s*/gm, ""))}
          </p>
        );
      })}
    </>
  );
}

/** The feed state at this moment, for a confirmed order. */
const feedNow = (snap: Parameters<typeof effectiveState>[0], s: { connected: boolean; clockSkewMs: number }) =>
  effectiveState(snap, s.connected, Date.now() + s.clockSkewMs);

function ProposalCard({ card, messageId }: { card: Card; messageId: string }) {
  const stream = useMarketStream();
  const snap = stream.instruments[card.symbol];
  const d = instrumentMeta(card.symbol).decimals;
  const f = (v: number) => formatNumber(v, d);
  const settle = (status: Card["status"], result: string) => updateCard(messageId, card.id, { status, result });

  const confirm = () => {
    if (card.kind === "trade") {
      const gs = guardStateStore.get();
      if (gs.lock) return settle("failed", `Not placed: new trades are locked (${gs.lock.reason})`);
      const state = feedNow(snap, stream);
      const r = executeOpen(
        {
          symbol: card.symbol,
          side: card.side,
          stop: card.stop,
          target: card.target,
          strategy: card.strategy ?? "AI agent",
          origin: "agent",
          note: card.reason.slice(0, 200),
          requested: card.price,
        },
        snap,
        state,
      );
      return r.ok
        ? settle("done", `Filled ${card.side > 0 ? "BUY" : "SELL"} ${PAPER_LOTS.toFixed(2)} at ${f(r.position.entry)}`)
        : settle("failed", `Not placed: ${r.error}`);
    }
    if (card.kind === "close") {
      const p = deskStore.get().open.find((x) => x.id === card.positionId);
      if (!p) return settle("failed", "That position is already closed");
      const state = feedNow(snap, stream);
      if (!isUsable(state) || state === "closed") return settle("failed", "No live price to close at right now");
      const done = executeClose(p, snap, "manual");
      return done
        ? settle(
            "done",
            `Closed at ${f(done.exit)}, ${done.pnl >= 0 ? "+" : "−"}$${formatNumber(Math.abs(done.pnl), 2)}`,
          )
        : settle("failed", "Couldn't close it");
    }
    addPriceAlert({
      symbol: card.symbol,
      direction: card.direction,
      price: card.price,
      note: card.note,
      origin: "agent",
    });
    const tg = alertsStore.get().settings.telegram;
    settle("done", `Alert set${tg ? "; it goes to Telegram too" : ""}`);
  };

  let title: ReactNode;
  let rows: [string, ReactNode][] = [];
  let body: string | undefined;
  if (card.kind === "trade") {
    title = (
      <>
        <span className={card.side > 0 ? "text-up" : "text-down"}>{card.side > 0 ? "Buy" : "Sell"}</span>{" "}
        {PAPER_LOTS.toFixed(2)} {card.symbol}
      </>
    );
    const risk = Math.abs(card.price - card.stop);
    const reward = Math.abs(card.target - card.price);
    rows = [
      ["Price when suggested", f(card.price)],
      ["Stop", f(card.stop)],
      ["Target", f(card.target)],
      ["Reward to risk", risk > 0 ? `${(reward / risk).toFixed(2)}R` : "—"],
    ];
    body = card.reason;
  } else if (card.kind === "close") {
    const p = deskStore.get().open.find((x) => x.id === card.positionId);
    title = <>Close {card.symbol}</>;
    rows = p ? [["Position", `${p.side > 0 ? "Buy" : "Sell"} ${p.lots.toFixed(2)} from ${f(p.entry)}`]] : [];
    body = card.reason;
  } else {
    title = (
      <>
        Alert: {card.symbol} {card.direction} {f(card.price)}
      </>
    );
    body = card.note;
  }

  return (
    <div
      className={cn(
        "bg-background grid gap-3 rounded-lg border border-l-[3px] px-4 py-3.5",
        card.status === "done" ? "border-l-up" : card.status === "failed" ? "border-l-down" : "border-l-primary",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-sm font-semibold">{title}</b>
        <Chip
          tone={
            card.status === "done"
              ? "up"
              : card.status === "failed"
                ? "down"
                : card.status === "dismissed"
                  ? "muted"
                  : "blue"
          }
          className="ml-auto"
        >
          {card.status === "pending"
            ? "Needs your OK"
            : card.status === "done"
              ? "Done"
              : card.status === "failed"
                ? "Not done"
                : "Dismissed"}
        </Chip>
      </div>
      {rows.length > 0 && (
        <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-x-4 gap-y-2 text-[13px]">
          {rows.map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-muted-foreground text-xs">{k}</dt>
              <dd className="num m-0">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {body && <p className="text-soft-foreground m-0 text-[13px] text-pretty">{body}</p>}
      {card.status === "pending" ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primary} onClick={confirm}>
            {card.kind === "trade" ? "Place paper trade" : card.kind === "close" ? "Close position" : "Set alert"}
          </button>
          <button type="button" className={secondary} onClick={() => settle("dismissed", "Dismissed")}>
            Dismiss
          </button>
        </div>
      ) : (
        card.result && (
          <p
            role="status"
            className={cn("m-0 text-[13px]", card.status === "failed" ? "text-down" : "text-muted-foreground")}
          >
            {card.result}
          </p>
        )
      )}
      {card.kind === "trade" && card.status === "pending" && (
        <p className="text-muted-foreground m-0 text-xs">
          Fills at the live price when you confirm, which may differ from the price above.
        </p>
      )}
    </div>
  );
}

function PriceAlerts() {
  const [list] = priceAlertsStore.use();
  const [alerts] = alertsStore.use();
  return (
    <Panel title="Price alerts" right={list.length > 0 && <Chip>{list.filter((a) => !a.firedAt).length} waiting</Chip>}>
      {list.length === 0 ? (
        <p className="text-muted-foreground m-0 text-[13px]">
          None yet. Ask the agent, for example “alert me if gold falls below the Asian low”.
        </p>
      ) : (
        <ul className="m-0 grid list-none gap-2 p-0">
          {list.map((a) => (
            <li key={a.id} className="flex items-center gap-2 border-b pb-2 text-[13px] last:border-0 last:pb-0">
              <div className="min-w-0 flex-1">
                <div className="num truncate">
                  {a.symbol} {a.direction} {formatNumber(a.price, instrumentMeta(a.symbol).decimals)}
                </div>
                <div className="text-muted-foreground truncate text-xs">
                  {a.firedAt ? `Fired ${formatIstDay(a.firedAt)}, ${formatIstTime(a.firedAt)}` : a.note || "Waiting"}
                </div>
              </div>
              <button
                type="button"
                aria-label={`Remove alert ${a.symbol} ${a.direction} ${a.price}`}
                className="text-muted-foreground hover:text-foreground min-h-9 rounded-lg px-2 text-xs"
                onClick={() => removePriceAlert(a.id)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <Note>
        Alerts fire once, in the Alert center{alerts.settings.telegram ? " and on Telegram" : ""}, while Isobar is open
        in a tab. {alerts.settings.telegram ? "" : "Turn on Telegram in the Alert center to get them on your phone."}
      </Note>
    </Panel>
  );
}

function AboutPanel() {
  return (
    <Panel title="What it can do">
      <ul className="text-soft-foreground m-0 grid list-disc gap-1.5 pl-5 text-[13px]">
        <li>Read live prices, the gold analysis, key levels, the calendar, news and the signal scanner.</li>
        <li>Suggest paper trades with a stop and target, or closing a position. You confirm each one.</li>
        <li>Suggest price alerts, which can go to Telegram.</li>
        <li>Review your closed paper trades and coach you on patterns.</li>
      </ul>
      <Note>
        Your conversation stays in this browser. Each question sends it, with a summary of the paper account, to your
        server and from there to the AI provider. It is practice and information, not financial advice.
      </Note>
    </Panel>
  );
}
