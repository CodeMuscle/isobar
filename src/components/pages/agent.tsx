"use client";

import { useEffect, useState } from "react";
import { AgentGate, ChatThread, PROVIDER_NAMES } from "@/components/agent/chat-thread";
import { Chip, Empty, Note, Page, PageHeader, Panel, PaperNotice } from "@/components/shell/page";
import { useAgentProviders } from "@/components/agent/chat-thread";
import { removePriceAlert, alertsStore, priceAlertsStore } from "@/hooks/use-account";
import {
  archiveConversation,
  chatsStore,
  deleteConversation,
  findTrade,
  migrateOldChat,
  newConversation,
  openTradeDetail,
  renameConversation,
  type Conversation,
} from "@/hooks/use-chats";
import { formatNumber } from "@/lib/format";
import { instrumentMeta } from "@/lib/instruments";
import { formatIstDay, formatIstTime } from "@/lib/time";
import { cn } from "@/lib/utils";

const PROMPTS = [
  "What is gold doing right now, and what are the key levels?",
  "How are we doing this week, and which strategy is best lately?",
  "Show me the trades we lost money on this week.",
  "Is there a setup worth taking on the 15m? Suggest a trade with a stop.",
  "Set an alert for gold breaking above today's high.",
];

/** Starting questions for a conversation about the app itself. */
const SYSTEM_PROMPTS = [
  "Is everything running properly right now?",
  "Why were trades skipped or refused today?",
  "Have any Telegram alerts failed to send?",
  "What has the strategy runner done today?",
];

type Filter = "all" | "general" | "trade" | "system" | "archived";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "general", label: "General" },
  { id: "trade", label: "Trades" },
  { id: "system", label: "System" },
  { id: "archived", label: "Archived" },
];

export function Agent() {
  const { providers } = useAgentProviders();
  useEffect(() => {
    migrateOldChat();
    // The workspace always has a general conversation to type into.
    if (!chatsStore.get().conversations.some((c) => c.kind === "general" && !c.archived)) newConversation("general");
  }, []);

  return (
    <Page>
      <PageHeader
        title="AI agent"
        subtitle="Your conversations about the market, your trades and the platform"
        chip={
          providers && providers.length ? (
            <Chip tone="blue">{providers.map((p) => PROVIDER_NAMES[p] ?? p).join(" · ")}</Chip>
          ) : undefined
        }
      />
      <PaperNotice>
        The agent reads live prices, the gold analysis, the calendar, news, the scanner and this browser&apos;s paper
        account. It can only suggest trades and alerts: nothing happens until you confirm the card. Risk checks are made
        by the app, never by the AI.
      </PaperNotice>
      <AgentGate>{(key, list) => <Workspace ownerKey={key} providers={list} />}</AgentGate>
      <div className="grid grid-cols-2 items-start gap-6 @max-[720px]:grid-cols-1">
        <PriceAlerts />
        <AboutPanel />
      </div>
    </Page>
  );
}

function Workspace({
  ownerKey,
  providers,
}: {
  ownerKey: string;
  providers: Parameters<typeof ChatThread>[0]["providers"];
}) {
  const [chats, setChats] = chatsStore.use();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const list = [...chats.conversations]
    .filter((c) => (filter === "archived" ? c.archived : !c.archived && (filter === "all" || c.kind === filter)))
    .filter((c) => !q || c.title.toLowerCase().includes(q) || c.items.some((m) => m.content.toLowerCase().includes(q)))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const activeId =
    selected && chats.conversations.some((c) => c.id === selected)
      ? selected
      : (chats.conversations.find((c) => c.id === chats.current)?.id ?? list[0]?.id ?? null);
  const active = chats.conversations.find((c) => c.id === activeId) ?? null;

  const start = () => setSelected(newConversation("general"));
  const startSystem = () => setSelected(newConversation("system", { title: "System check" }));

  return (
    <div className="bg-card shadow-card grid min-h-[min(72dvh,760px)] grid-cols-[300px_minmax(0,1fr)] overflow-hidden rounded-xl border @max-[860px]:grid-cols-1">
      <aside
        aria-label="Conversations"
        className="flex min-h-0 flex-col border-r @max-[860px]:max-h-[340px] @max-[860px]:border-r-0 @max-[860px]:border-b"
      >
        <div className="grid gap-2 border-b p-3">
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <button
              type="button"
              onClick={start}
              className="bg-primary text-primary-foreground min-h-10 rounded-lg px-3 text-sm font-medium"
            >
              New conversation
            </button>
            <button
              type="button"
              onClick={startSystem}
              title="Ask about feeds, alerts, Telegram, the bot and the strategy runner"
              className="hover:bg-accent min-h-10 rounded-lg border px-3 text-sm"
            >
              System check
            </button>
          </div>
          <label className="sr-only" htmlFor="chat-search">
            Search conversations
          </label>
          <input
            id="chat-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations"
            className="bg-background focus-visible:border-ring min-h-10 rounded-lg border px-3 text-sm outline-none"
          />
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={cn(
                  "min-h-9 rounded-md px-2.5 text-xs",
                  filter === f.id
                    ? "bg-primary/15 text-foreground font-medium"
                    : "text-muted-foreground hover:bg-accent",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
        <ul className="m-0 min-h-0 flex-1 list-none overflow-y-auto p-1.5">
          {list.length === 0 ? (
            <li className="text-muted-foreground p-3 text-[13px]">
              {query
                ? "No conversation matches."
                : filter === "archived"
                  ? "Nothing archived."
                  : "No conversations yet."}
            </li>
          ) : (
            list.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  aria-current={c.id === activeId ? "true" : undefined}
                  onClick={() => {
                    setSelected(c.id);
                    if (c.kind === "general") setChats((s) => ({ ...s, current: c.id }));
                  }}
                  className={cn(
                    "grid min-h-11 w-full gap-0.5 rounded-lg px-3 py-2 text-left",
                    c.id === activeId ? "bg-sidebar-active" : "hover:bg-accent",
                  )}
                >
                  <span className="flex items-center gap-2">
                    <Chip
                      tone={c.kind === "trade" ? "amber" : c.kind === "system" ? "blue" : "muted"}
                      className="flex-none"
                    >
                      {c.kind === "trade" ? "Trade" : c.kind === "system" ? "System" : "General"}
                    </Chip>
                    <span className="truncate text-[13px] font-medium">{c.title}</span>
                  </span>
                  <span className="text-muted-foreground num text-xs">
                    {formatIstDay(c.updatedAt)} {formatIstTime(c.updatedAt)} · {c.items.length} message
                    {c.items.length === 1 ? "" : "s"}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-col">
        {active ? (
          <>
            <ThreadHeader c={active} onDeleted={() => setSelected(null)} />
            <ChatThread
              key={active.id}
              conversationId={active.id}
              ownerKey={ownerKey}
              providers={providers}
              prompts={active.kind === "general" ? PROMPTS : active.kind === "system" ? SYSTEM_PROMPTS : []}
              className="min-h-0 flex-1"
              listClassName="h-[min(56dvh,600px)] @max-[860px]:h-[52dvh]"
            />
          </>
        ) : (
          <div className="grid flex-1 place-content-center gap-3 p-6 text-center">
            <Empty>Start a conversation, or open any trade and choose “Summarise this trade”.</Empty>
            <button
              type="button"
              onClick={start}
              className="bg-primary text-primary-foreground min-h-10 justify-self-center rounded-lg px-4 text-sm font-medium"
            >
              New conversation
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function ThreadHeader({ c, onDeleted }: { c: Conversation; onDeleted: () => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(c.title);
  const trade = c.kind === "trade" && c.tradeId ? findTrade(c.tradeId) : null;
  const btn = "text-muted-foreground hover:text-foreground hover:bg-accent min-h-9 rounded-lg px-2.5 text-xs";
  return (
    <div className="flex flex-wrap items-center gap-2 border-b px-5 py-2.5">
      {editing ? (
        <form
          className="flex min-w-0 flex-1 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            renameConversation(c.id, draft);
            setEditing(false);
          }}
        >
          <label className="sr-only" htmlFor="rename-chat">
            Conversation name
          </label>
          <input
            id="rename-chat"
            autoFocus
            maxLength={80}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="bg-background min-h-9 min-w-0 flex-1 rounded-md border px-2 text-sm"
          />
          <button type="submit" className={btn}>
            Save
          </button>
        </form>
      ) : (
        <h2 className="m-0 min-w-0 flex-1 truncate text-sm font-medium">{c.title}</h2>
      )}
      {c.kind === "trade" && (
        <button
          type="button"
          className={btn}
          disabled={!trade}
          title={trade ? undefined : "This trade is no longer in the paper desk"}
          onClick={() => c.tradeId && openTradeDetail(c.tradeId)}
        >
          {trade ? "Open trade" : "Trade removed"}
        </button>
      )}
      {!editing && (
        <button
          type="button"
          className={btn}
          onClick={() => {
            setDraft(c.title);
            setEditing(true);
          }}
        >
          Rename
        </button>
      )}
      <button type="button" className={btn} onClick={() => archiveConversation(c.id, !c.archived)}>
        {c.archived ? "Unarchive" : "Archive"}
      </button>
      <button
        type="button"
        className={cn(btn, "hover:text-down")}
        onClick={() => {
          if (confirm("Delete this conversation from this browser?")) {
            deleteConversation(c.id);
            onDeleted();
          }
        }}
      >
        Delete
      </button>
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
        <li>Explain any single trade: open it from the journal or positions and choose “Summarise this trade”.</li>
      </ul>
      <Note>
        Conversations stay in this browser and are not synced. Each question sends it, with a summary of the paper
        account, to your server and from there to the AI provider. It is practice and information, not financial advice.
      </Note>
    </Panel>
  );
}
