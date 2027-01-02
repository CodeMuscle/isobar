"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Chip, Empty, ErrorNote, Field, inputCls, Loading, Panel } from "@/components/shell/page";
import { useMarketStream } from "@/hooks/market-stream";
import { useCalendar } from "@/hooks/use-calendar";
import { addPriceAlert, alertsStore, guardStateStore } from "@/hooks/use-account";
import { buildContext, historyFor, type Card, type ChatItem } from "@/hooks/use-agent";
import {
  appendTo,
  buildOps,
  buildTradeFocus,
  chatsStore,
  findTrade,
  getConversation,
  updateCardIn,
} from "@/hooks/use-chats";
import { deskStore } from "@/hooks/use-desk";
import { speechSupported, useSpeech } from "@/hooks/use-speech";
import { parseSpoken, useVoiceActions, type VoiceHooks } from "@/hooks/use-voice";
import { errorOf, ownerFetch, useOwnerKey, writeOwnerKey } from "@/hooks/use-owner";
import { executeClose, executeOpen } from "@/hooks/use-trading";
import { AGENT_MAX_CHARS, TOOL_LABELS, type AgentProvider, type AgentReply, type AgentStreamEvent } from "@/lib/agent";
import { effectiveState, isUsable } from "@/lib/freshness";
import { formatNumber } from "@/lib/format";
import { instrumentMeta } from "@/lib/instruments";
import { PAPER_LOTS } from "@/lib/sequence";
import { formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

export const primary =
  "bg-primary text-primary-foreground inline-flex min-h-10 items-center justify-center rounded-lg px-4 text-sm font-medium disabled:opacity-40";
export const secondary =
  "inline-flex min-h-10 items-center justify-center rounded-lg border px-4 text-sm disabled:opacity-40";

export const PROVIDER_NAMES: Record<string, string> = { claude: "Claude", gemini: "Gemini", groq: "Groq" };

/** The opening question of a trade conversation, sent by itself the first time it is opened. */
export const TRADE_SUMMARY_ASK =
  "Summarise this trade: what it is, why it was taken, the entry, how it was managed, the outcome so far, what could be better, and the lessons.";

let providersCache: Promise<AgentProvider[]> | null = null;
/** Which AI providers the server has a key for. Asked once per page load. */
export function useAgentProviders(): { providers: AgentProvider[] | null; error: boolean } {
  const [state, setState] = useState<{ providers: AgentProvider[] | null; error: boolean }>({
    providers: null,
    error: false,
  });
  useEffect(() => {
    providersCache ??= fetch("/api/agent", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { providers: AgentProvider[] }) => j.providers);
    let live = true;
    providersCache.then(
      (providers) => live && setState({ providers, error: false }),
      () => {
        providersCache = null;
        if (live) setState({ providers: null, error: true });
      },
    );
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/**
 * Shows its children only when the agent can be used: the server has an AI key and this browser has the
 * owner passphrase. Otherwise it says what is missing.
 */
export function AgentGate({ children }: { children: (ownerKey: string, providers: AgentProvider[]) => ReactNode }) {
  const key = useOwnerKey();
  const { providers, error } = useAgentProviders();
  if (error) return <ErrorNote action={<RetryButton />}>Can&apos;t reach the app server to check the agent.</ErrorNote>;
  if (providers === null) return <Loading label="Checking the agent…" rows={2} />;
  if (!providers.length)
    return (
      <p className="m-0 text-[13px]">
        The agent needs one AI key on the server: GROQ_API_KEY or GEMINI_API_KEY (both have free tiers) or
        ANTHROPIC_API_KEY. Add it in Vercel → Settings → Environment Variables and redeploy.
      </p>
    );
  if (!key) return <PassphraseGate />;
  return <>{children(key, providers)}</>;
}

/** Trade conversations whose first summary has been asked for in this page load. */
const autoAsked = new Set<string>();

/**
 * One conversation: its messages, the cards it suggested, and the box to ask more. Used by the AI agent
 * page, the floating assistant and each trade's detail, so they all behave the same.
 */
export function ChatThread({
  conversationId,
  ownerKey,
  providers,
  prompts = [],
  className,
  listClassName,
  initialAsk,
  voice,
  voiceHooks,
}: {
  conversationId: string;
  /** Something said to the floating assistant (a question to send), or a request to start listening. Acted on when `n` changes. */
  voice?: { n: number; text?: string; listen?: boolean };
  /** What "new chat" and "close" do where this thread is shown. */
  voiceHooks?: VoiceHooks;
  /** A question to send by itself when the conversation is new. */
  initialAsk?: string;
  ownerKey: string;
  providers: AgentProvider[];
  prompts?: string[];
  className?: string;
  listClassName?: string;
}) {
  const [chats, setChats] = chatsStore.use();
  const convo = chats.conversations.find((c) => c.id === conversationId) ?? null;
  const items = convo?.items ?? [];
  const stream = useMarketStream();
  const calendar = useCalendar();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  /** What the agent is doing right now, from the streamed progress events. */
  const [progress, setProgress] = useState<Progress>({ provider: null, tools: [], text: "" });
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items.length, busy, conversationId]);

  // While the reply is written, follow it, unless the reader scrolled up to read something else.
  useEffect(() => {
    const el = listRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, [progress.text]);

  const send = async (text: string) => {
    const content = text.trim().slice(0, AGENT_MAX_CHARS);
    const c = getConversation(conversationId);
    if (!content || busyRef.current || !c) return;
    busyRef.current = true;
    setDraft("");
    setError(null);
    appendTo(conversationId, { role: "user", content });
    setBusy(true);
    setProgress({ provider: null, tools: [], text: "" });
    try {
      let focus;
      if (c.kind === "trade" && c.tradeId) {
        const found = findTrade(c.tradeId);
        if (!found) throw new Error("gone");
        focus = buildTradeFocus(found.trade, found.status);
      }
      const res = await ownerFetch(
        "/api/agent",
        {
          method: "POST",
          body: JSON.stringify({
            messages: historyFor(getConversation(conversationId)?.items ?? []),
            context: buildContext(stream.instruments, calendar.data?.events ?? []),
            focus,
            provider: chatsStore.get().provider ?? undefined,
            ...(c.kind === "system" ? { scope: "system", ops: buildOps() } : {}),
            stream: true,
          }),
        },
        ownerKey,
      );
      if (!res.ok) {
        setError(
          res.status === 401
            ? "The saved passphrase was refused. Forget it and enter it again."
            : res.status === 429
              ? `${await errorOf(res)} Wait a minute and try again.`
              : await errorOf(res),
        );
      } else {
        const r = await readReply(res, (e) =>
          setProgress((p) =>
            e.type === "provider"
              ? { provider: e.provider, tools: [], text: "" }
              : e.type === "tool"
                ? { ...p, tools: [...p.tools, e.tool] }
                : e.type === "text"
                  ? { ...p, text: p.text + e.text }
                  : e.type === "reset"
                    ? { ...p, text: "" }
                    : p,
          ),
        );
        if ("error" in r) throw new AgentFailed(r.error);
        appendTo(conversationId, {
          role: "assistant",
          content: r.reply,
          tools: r.tools,
          model: r.model,
          provider: r.provider,
          fallback: r.fallbackFrom?.length
            ? `${r.fallbackFrom.map((x) => PROVIDER_NAMES[x.provider] ?? x.provider).join(" and ")} failed, so ${
                PROVIDER_NAMES[r.provider] ?? r.provider
              } answered.`
            : undefined,
          cards: r.proposals.map((p) => ({ ...p, status: "pending" as const })),
        });
      }
    } catch (e) {
      setError(
        e instanceof AgentFailed
          ? e.message
          : e instanceof Error && e.message === "gone"
            ? "This trade is no longer in the paper desk, so the agent can't read it."
            : "Can't reach the app server. Check your connection and try again.",
      );
    }
    busyRef.current = false;
    setBusy(false);
  };

  // Push to talk: the words show in the box as they're heard; the phrase runs the moment it's final.
  const runVoice = useVoiceActions();
  const [heard, setHeard] = useState("");
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [canSpeak, setCanSpeak] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setCanSpeak(speechSupported()), 0);
    return () => clearTimeout(t);
  }, []);
  const spoken = (text: string) => {
    const cmd = parseSpoken(text);
    if (!cmd) return;
    const done = runVoice(cmd, voiceHooks);
    if (done === false) {
      setVoiceNote(null);
      if (cmd.kind === "ask") void send(cmd.text);
    } else setVoiceNote(done);
  };
  const speech = useSpeech({ onFinal: spoken, onInterim: setHeard });
  useEffect(() => {
    if (!voice?.n) return;
    const t = setTimeout(() => {
      if (voice.text) spoken(voice.text);
      else if (voice.listen) speech.start();
    }, 0);
    return () => clearTimeout(t);
    // Only when something new is said to the floating assistant.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice?.n]);

  // A trade conversation opens with a summary of the trade; a pill's question is sent as it opens. Once each.
  useEffect(() => {
    const first = convo?.kind === "trade" ? TRADE_SUMMARY_ASK : initialAsk;
    if (!convo || !first || convo.items.length || autoAsked.has(convo.id)) return;
    const id = convo.id;
    const t = setTimeout(() => {
      if (autoAsked.has(id)) return;
      autoAsked.add(id);
      void send(first);
    }, 0);
    return () => clearTimeout(t);
    // Only when a new trade conversation is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convo?.id]);

  if (!convo) return <Empty>That conversation was deleted.</Empty>;

  return (
    <section className={cn("flex min-w-0 flex-col", className)} aria-label={convo.title}>
      <div
        ref={listRef}
        className={cn("grid min-h-0 flex-1 content-start gap-5 overflow-y-auto px-5 py-4", listClassName)}
        aria-live="polite"
      >
        {items.length === 0 && !busy ? (
          <div className="grid content-start gap-3">
            <Empty>
              Ask anything about gold, your trades or the platform{prompts.length ? ". Try one of these:" : "."}
            </Empty>
            {prompts.length > 0 && (
              <div className="flex flex-wrap justify-center gap-2">
                {prompts.map((p) => (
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
            )}
          </div>
        ) : (
          items.map((m) => <Message key={m.id} m={m} conversationId={conversationId} />)
        )}
        {busy && <Working progress={progress} />}
      </div>
      {error && (
        <div className="px-5">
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
        className="flex flex-wrap items-end gap-2 border-t px-5 py-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <label className="sr-only" htmlFor={`ask-${conversationId}`}>
          Message the agent
        </label>
        <textarea
          id={`ask-${conversationId}`}
          rows={2}
          maxLength={AGENT_MAX_CHARS}
          value={speech.listening && heard ? heard : draft}
          readOnly={speech.listening}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(draft);
            }
          }}
          placeholder={
            convo.kind === "trade"
              ? "Ask about this trade…"
              : convo.kind === "system"
                ? "Ask about feeds, alerts, the bot or Telegram…"
                : "Ask about gold, a trade idea, or your results…"
          }
          className="bg-background focus-visible:border-ring min-h-11 min-w-0 flex-1 resize-none rounded-lg border px-3 py-2.5 text-sm outline-none"
        />
        {canSpeak && (
          <button
            type="button"
            aria-pressed={speech.listening}
            aria-label={speech.listening ? "Stop listening" : "Speak (Alt+V)"}
            title={speech.listening ? "Stop listening" : "Speak (Alt+V)"}
            data-testid="mic"
            onClick={() => (speech.listening ? speech.stop() : speech.start())}
            className={cn(
              "grid size-11 flex-none place-items-center rounded-lg border",
              speech.listening ? "bg-primary text-primary-foreground border-transparent" : "hover:bg-accent",
            )}
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
              className={cn("size-5 fill-none stroke-current", speech.listening && "motion-safe:animate-pulse")}
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          </button>
        )}
        <button type="submit" className={primary} disabled={busy || !draft.trim()}>
          Send
        </button>
        {(speech.error || voiceNote || speech.listening) && (
          <p role="status" className="text-muted-foreground m-0 w-full text-xs" data-testid="voice-status">
            {speech.error ??
              (speech.listening
                ? "Listening… say a question, or “open positions”, “dark mode”, “new chat”."
                : voiceNote)}
          </p>
        )}
        {providers.length > 1 && (
          <label className="text-muted-foreground flex w-full items-center gap-2 text-xs">
            Answer with
            <select
              className="bg-background min-h-9 rounded-md border px-2 text-xs"
              value={chats.provider ?? ""}
              onChange={(e) => setChats((s) => ({ ...s, provider: (e.target.value || null) as AgentProvider | null }))}
            >
              <option value="">Automatic</option>
              {providers.map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_NAMES[p] ?? p} first
                </option>
              ))}
            </select>
          </label>
        )}
      </form>
    </section>
  );
}

class AgentFailed extends Error {}

/**
 * Reads a streamed reply: progress events while the agent works, then the reply.
 * A server that answers with plain JSON (an older one, or an error before streaming) works too.
 */
async function readReply(
  res: Response,
  onEvent: (e: AgentStreamEvent) => void,
): Promise<AgentReply | { error: string }> {
  if (!res.headers.get("content-type")?.includes("ndjson") || !res.body) return (await res.json()) as AgentReply;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    buf += dec.decode(value, { stream: !done });
    const lines = buf.split("\n");
    buf = done ? "" : (lines.pop() ?? "");
    for (const l of lines) {
      if (!l.trim()) continue;
      const e = JSON.parse(l) as AgentStreamEvent;
      if (e.type === "done") return e.reply;
      if (e.type === "error") return { error: e.error };
      onEvent(e);
    }
    if (done) return { error: "The answer was cut off. Try again." };
  }
}

interface Progress {
  provider: AgentProvider | null;
  tools: string[];
  /** The reply so far, word by word as the model writes it. */
  text: string;
}

/** Shows what the agent is doing while it works, step by step, then its reply as it is written. */
function Working({ progress }: { progress: Progress }) {
  const last = progress.tools[progress.tools.length - 1];
  const name = progress.provider ? (PROVIDER_NAMES[progress.provider] ?? progress.provider) : "";
  if (progress.text)
    return (
      <div className="grid max-w-[min(100%,720px)] gap-2.5" data-testid="agent-writing">
        {/* Screen readers hear the finished reply once, not every word: this part is hidden from them. */}
        <div className="grid gap-2 text-sm leading-relaxed text-pretty" aria-hidden="true">
          <Rich text={progress.text} />
        </div>
        <p className="text-muted-foreground m-0 flex items-center gap-2 text-xs" role="status">
          <span className="bg-primary inline-block size-2 animate-pulse rounded-full motion-reduce:animate-none" />
          {name} is writing…
        </p>
      </div>
    );
  return (
    <div className="grid max-w-md gap-2" role="status" data-testid="agent-working">
      <p className="text-muted-foreground m-0 flex items-center gap-2 text-[13px]">
        <span className="bg-primary inline-block size-2 animate-pulse rounded-full motion-reduce:animate-none" />
        {!progress.provider
          ? "Starting…"
          : last
            ? `${PROVIDER_NAMES[progress.provider] ?? progress.provider} is checking ${(TOOL_LABELS[last] ?? last).toLowerCase()}…`
            : `${PROVIDER_NAMES[progress.provider] ?? progress.provider} is thinking…`}
      </p>
      {progress.tools.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label="Steps so far">
          {progress.tools.map((t, i) => (
            <li key={i}>
              <Chip>{TOOL_LABELS[t] ?? t}</Chip>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function RetryButton() {
  return (
    <button type="button" className="min-h-9 text-xs underline" onClick={() => location.reload()}>
      Try again
    </button>
  );
}

export function PassphraseGate() {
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

export function Message({ m, conversationId }: { m: ChatItem; conversationId: string }) {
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
        <ProposalCard key={c.id} card={c} messageId={m.id} conversationId={conversationId} />
      ))}
      <div className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
        {tools.map((t) => (
          <Chip key={t}>{TOOL_LABELS[t] ?? t}</Chip>
        ))}
        <span className="num">{formatIstTime(m.time)} IST</span>
        {m.model && (
          <span className="truncate">
            · {m.provider ? `${PROVIDER_NAMES[m.provider] ?? m.provider}, ` : ""}
            {m.model}
          </span>
        )}
      </div>
      {m.fallback && (
        <p className="text-amber m-0 text-xs" role="note">
          {m.fallback}
        </p>
      )}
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

function ProposalCard({ card, messageId, conversationId }: { card: Card; messageId: string; conversationId: string }) {
  const stream = useMarketStream();
  const snap = stream.instruments[card.symbol];
  const d = instrumentMeta(card.symbol).decimals;
  const f = (v: number) => formatNumber(v, d);
  const settle = (status: Card["status"], result: string) =>
    updateCardIn(conversationId, messageId, card.id, { status, result });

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
