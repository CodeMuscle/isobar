"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { chatsStore, getConversation, newConversation } from "@/hooks/use-chats";
import { localStore } from "@/hooks/use-local";
import { speechSupported, useSpeech } from "@/hooks/use-speech";
import { parseSpoken, useVoiceActions, voiceStore } from "@/hooks/use-voice";
import { WAKE } from "@/lib/voice";
import { cn } from "@/lib/utils";
import { z } from "zod";
import { AgentGate, ChatThread } from "./chat-thread";

/** Questions the pill can offer, by the part of the app the trader is on. */
const ASKS: { match: RegExp; asks: string[] }[] = [
  {
    match: /^\/(positions|journal|strategy-report|strategy-analytics|session-performance|perf)/,
    asks: [
      "Want to review your latest trades?",
      "Should we look at this week's performance?",
      "Which strategy has done best lately?",
    ],
  },
  {
    match: /^\/(signals|backtest|rulebook|algo-bot)/,
    asks: ["Need help reading a trading signal?", "Want to compare recent strategies?"],
  },
  {
    match: /^\/(risk|execution)/,
    asks: ["What is my open risk right now?", "Am I near any of my risk limits?"],
  },
  {
    match: /./,
    asks: [
      "Need a quick gold market breakdown?",
      "Curious about the current gold setup?",
      "Any big news coming up today?",
    ],
  },
];
const asksFor = (path: string) => ASKS.find((a) => a.match.test(path))!.asks;

/** Delay after the trader stops scrolling or clicking before the pill may show. */
const IDLE_MS = 3000;
/** How long the pill stays if ignored. */
const SHOW_MS = 9000;
/** At most one pill in this long, and never again after it is dismissed this many times in a day. */
const GAP_MS = 4 * 60_000;
const MAX_DISMISS = 3;

const pillStore = localStore(
  "isobar.assistant.v1",
  z.object({ hints: z.boolean(), last: z.number(), lastAsk: z.string(), dismissed: z.number(), day: z.number() }),
  { hints: true, last: 0, lastAsk: "", dismissed: 0, day: 0 },
);
const today = () => Math.floor(Date.now() / 864e5);

/**
 * The floating assistant: a small button at the bottom right that opens the general conversation, and
 * now and then a pill with a question to try. Hidden on the AI agent page, which is the full version.
 */
export function AssistantWidget() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [pill, setPill] = useState<string | null>(null);
  const [chats] = chatsStore.use();
  const [prefs, setPrefs] = pillStore.use();
  const [ask, setAsk] = useState<{ id: string; text: string } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const hidden = pathname.startsWith("/agent");
  const [voice, setVoice] = useState<{ n: number; text?: string; listen?: boolean } | undefined>(undefined);
  const [voicePrefs, setVoicePrefs] = voiceStore.use();
  const [canSpeak, setCanSpeak] = useState(false);
  const runVoice = useVoiceActions();
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  useEffect(() => {
    const t = setTimeout(() => setCanSpeak(speechSupported()), 0);
    return () => clearTimeout(t);
  }, []);

  /** Opens the assistant and either starts listening or hands it what was said. */
  const talk = (text?: string) => {
    setPill(null);
    setOpen(true);
    const c = chatsStore.get().current;
    if (!c || getConversation(c)?.kind !== "general") newConversation("general");
    setVoice((v) => ({ n: (v?.n ?? 0) + 1, ...(text ? { text } : { listen: true }) }));
  };

  // Alt+V anywhere opens the assistant listening.
  useEffect(() => {
    if (hidden || !canSpeak) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyV") {
        e.preventDefault();
        talk();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hidden, canSpeak]);

  // Hands-free: listens for "Hey Isobar" while the tab is open and shown, only once the owner turns it on.
  const wake = useSpeech({
    continuous: true,
    onFinal: (said) => {
      if (!WAKE.test(said)) return;
      const rest = said.replace(WAKE, "").trim();
      if (!rest) return talk();
      const cmd = parseSpoken(rest);
      if (!cmd) return;
      if (cmd.kind === "ask") return talk(cmd.text);
      runVoice(cmd, { close: () => setOpen(false), newChat: () => newConversation("general") });
    },
  });
  const wakeOn = voicePrefs.wake && canSpeak && !hidden;
  useEffect(() => {
    if (!wakeOn) return;
    let on = false;
    const sync = () => {
      const want = document.visibilityState === "visible";
      if (want && !on) wake.start();
      if (!want && on) wake.stop();
      on = want;
    };
    const t = setTimeout(sync, 0);
    document.addEventListener("visibilitychange", sync);
    return () => {
      clearTimeout(t);
      document.removeEventListener("visibilitychange", sync);
      wake.stop();
    };
    // start and stop are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wakeOn]);

  // The pill: one idle timer, restarted by scrolling and clicking, and one timer to hide it again.
  useEffect(() => {
    if (hidden || open || !prefs.hints) return;
    let idle: ReturnType<typeof setTimeout> | undefined;
    let interacted = false;
    const arm = () => {
      interacted = true;
      clearTimeout(idle);
      idle = setTimeout(() => {
        const p = pillStore.get();
        const now = Date.now();
        const dismissed = p.day === today() ? p.dismissed : 0;
        if (!interacted || now - p.last < GAP_MS || dismissed >= MAX_DISMISS) return;
        // Don't interrupt someone typing in a field.
        const el = document.activeElement;
        if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
        const choices = asksFor(location.pathname).filter((a) => a !== p.lastAsk);
        const ask = choices[Math.floor(Math.random() * choices.length)] ?? null;
        if (!ask) return;
        pillStore.set((x) => ({ ...x, last: now, lastAsk: ask }));
        setPill(ask);
      }, IDLE_MS);
    };
    window.addEventListener("scroll", arm, { passive: true });
    window.addEventListener("pointerdown", arm);
    return () => {
      clearTimeout(idle);
      window.removeEventListener("scroll", arm);
      window.removeEventListener("pointerdown", arm);
    };
  }, [hidden, open, prefs.hints]);

  useEffect(() => {
    if (!pill) return;
    const t = setTimeout(() => setPill(null), SHOW_MS);
    return () => clearTimeout(t);
  }, [pill]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("[role=dialog]")) {
        setOpen(false);
        button.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (hidden) return null;

  const current = chats.current && getConversation(chats.current)?.kind === "general" ? chats.current : null;
  const dismissPill = () => {
    setPill(null);
    pillStore.set((x) => ({ ...x, day: today(), dismissed: (x.day === today() ? x.dismissed : 0) + 1 }));
  };
  const openWith = (ask?: string | null) => {
    setPill(null);
    setOpen(true);
    if (ask) setAsk({ id: newConversation("general"), text: ask });
    else if (!current) newConversation("general");
  };

  return (
    <div className="pointer-events-none fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 flex flex-col items-end gap-3 max-sm:right-3">
      {open && (
        <div
          role="dialog"
          aria-label="AI assistant"
          className="bg-card shadow-pop pointer-events-auto flex h-[min(600px,calc(100dvh-6rem))] w-[min(420px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl border"
        >
          <div className="flex items-center gap-2 border-b px-4 py-2.5">
            <h2 className="m-0 text-sm font-medium whitespace-nowrap">AI assistant</h2>
            <span className="text-muted-foreground truncate text-xs max-sm:hidden">
              General · not tied to one trade
            </span>
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground hover:bg-accent ml-auto min-h-9 rounded-lg px-2 text-xs whitespace-nowrap"
              onClick={() => newConversation("general")}
            >
              New chat
            </button>
            <Link
              href="/agent"
              onClick={() => setOpen(false)}
              className="text-muted-foreground hover:text-foreground hover:bg-accent grid min-h-9 place-items-center rounded-lg px-2 text-xs"
            >
              History
            </Link>
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            <AgentGate>
              {(key, providers) =>
                chats.current ? (
                  <ChatThread
                    key={chats.current}
                    conversationId={chats.current}
                    ownerKey={key}
                    providers={providers}
                    prompts={asksFor(pathname)}
                    initialAsk={ask?.id === chats.current ? ask.text : undefined}
                    voice={voice}
                    voiceHooks={{
                      newChat: () => newConversation("general"),
                      close: () => {
                        setOpen(false);
                        button.current?.focus();
                      },
                    }}
                    className="min-h-0 flex-1"
                  />
                ) : null
              }
            </AgentGate>
          </div>
          <label className="text-muted-foreground flex items-center gap-2 border-t px-4 py-2 text-xs">
            <input
              type="checkbox"
              checked={prefs.hints}
              onChange={(e) => setPrefs((x) => ({ ...x, hints: e.target.checked }))}
              className="size-4"
            />
            Suggest questions now and then
          </label>
          {canSpeak && (
            <label className="text-muted-foreground flex items-start gap-2 border-t px-4 py-2 text-xs">
              <input
                type="checkbox"
                checked={voicePrefs.wake}
                onChange={(e) => setVoicePrefs({ wake: e.target.checked })}
                className="mt-px size-4 shrink-0"
                data-testid="wake-toggle"
              />
              <span>
                Listen for “Hey Isobar” while this tab is open
                {voicePrefs.wake && wake.listening ? " · listening" : ""}. The browser sends what the microphone hears
                to its speech service (Google, in Chrome) the whole time this is on.
                {wake.error ? ` ${wake.error}` : ""}
              </span>
            </label>
          )}
        </div>
      )}
      <div className="flex items-center gap-2">
        {pill && !open && (
          <div className="bg-card shadow-pop motion-safe:animate-in motion-safe:fade-in-0 pointer-events-auto flex max-w-[min(300px,calc(100vw-6rem))] items-center rounded-full border text-[13px]">
            <button
              type="button"
              className="min-h-10 truncate rounded-l-full py-2 pr-1 pl-4 text-left"
              onClick={() => openWith(pill)}
            >
              {pill}
            </button>
            <button
              type="button"
              aria-label="Dismiss suggestion"
              className="text-muted-foreground hover:text-foreground grid size-10 flex-none place-items-center rounded-r-full"
              onClick={dismissPill}
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="size-4 stroke-current"
                strokeWidth="2"
                strokeLinecap="round"
              >
                <path d="M7 7l10 10M17 7L7 17" />
              </svg>
            </button>
          </div>
        )}
        <button
          ref={button}
          type="button"
          aria-expanded={open}
          aria-label={open ? "Close AI assistant" : "Open AI assistant"}
          title={open ? undefined : canSpeak ? "AI assistant · hold or press Alt+V to speak" : "AI assistant"}
          aria-keyshortcuts={canSpeak ? "Alt+V" : undefined}
          onClick={() => {
            if (held.current) return void (held.current = false);
            if (open) setOpen(false);
            else openWith();
          }}
          // Press and hold to speak.
          onPointerDown={() => {
            if (!canSpeak || open) return;
            hold.current = setTimeout(() => {
              held.current = true;
              talk();
            }, 450);
          }}
          onPointerUp={() => hold.current && clearTimeout(hold.current)}
          onPointerLeave={() => hold.current && clearTimeout(hold.current)}
          onContextMenu={(e) => canSpeak && e.preventDefault()}
          className={cn(
            "bg-primary text-primary-foreground shadow-pop pointer-events-auto grid size-12 place-items-center rounded-full transition-transform select-none [-webkit-touch-callout:none] hover:scale-105 motion-reduce:transition-none",
            wakeOn && wake.listening && "ring-primary/40 ring-4",
          )}
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="size-6 fill-none stroke-current"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {open ? (
              <path d="M6 6l12 12M18 6L6 18" />
            ) : (
              <>
                <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
                <path d="M9 11h.01M12 11h.01M15 11h.01" />
              </>
            )}
          </svg>
        </button>
      </div>
    </div>
  );
}
