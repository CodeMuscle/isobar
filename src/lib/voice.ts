/**
 * Spoken commands that run at once in the browser, without asking the AI: moving between pages, the
 * theme, and the assistant itself. Anything else is a question for the agent. Nothing here trades:
 * a trade is only ever a card the owner confirms.
 */

export type VoiceCommand =
  | { kind: "go"; href: string; label: string }
  | { kind: "theme"; theme: "dark" | "light" | "system" }
  | { kind: "new-chat" }
  | { kind: "close" }
  | { kind: "cancel" }
  | { kind: "ask"; text: string };

export interface VoicePage {
  href: string;
  label: string;
}

/** Said to wake the assistant when hands-free listening is on. */
export const WAKE = /^(?:hey |ok |okay |hi )?(?:isobar|iso bar|ice a bar|isabar|isobel)\b[\s,.!?]*/i;

/** Other names people say for some pages. */
const ALIASES: Record<string, string[]> = {
  "/": ["home", "overview", "dashboard", "gold overview"],
  "/gold-charts": ["chart", "charts", "gold chart"],
  "/ai-brief": ["brief", "market brief"],
  "/agent": ["agent", "assistant history", "chat history"],
  "/economic-calendar": ["calendar", "economic calendar", "news calendar"],
  "/fed-watch": ["news", "fed", "fed watch"],
  "/pnl": ["p and l", "pnl", "profit and loss", "p&l"],
  "/positions": ["positions", "open trades", "my trades", "trades"],
  "/risk-guard": ["risk guard", "kill switch", "drawdown"],
  "/alerts": ["alerts", "alert center"],
  "/journal": ["journal", "trade journal"],
  "/algo-bot": ["bot", "algo bot", "the bot"],
  "/strategy-report": ["strategy report", "report", "runner"],
  "/backtest": ["backtest", "replay"],
  "/settings": ["settings", "preferences"],
  "/weekly-review": ["weekly review", "week review", "review", "my week", "this week"],
  "/config": ["keys", "config", "configuration"],
};

const clean = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The page a spoken name points to: an exact alias or label first, then a label that contains it. */
export function findPage(said: string, pages: VoicePage[]): VoicePage | null {
  const s = clean(said)
    .replace(/^(the|my) /, "")
    .replace(/ page$/, "");
  if (!s) return null;
  for (const p of pages) {
    const names = [clean(p.label), ...(ALIASES[p.href] ?? []).map(clean)];
    if (names.includes(s)) return p;
  }
  // "risk and position sizing" from "position sizing"; whole words only, at least 4 letters.
  if (s.length < 4) return null;
  return pages.find((p) => ` ${clean(p.label)} `.includes(` ${s} `)) ?? null;
}

/** What to do with what was said. A question or anything unclear goes to the agent as it was said. */
export function parseVoiceCommand(said: string, pages: VoicePage[]): VoiceCommand | null {
  const text = said.replace(WAKE, "").trim();
  const s = clean(text);
  if (!s) return null;
  if (/^(cancel|never mind|nevermind|stop listening|stop|forget it)$/.test(s)) return { kind: "cancel" };
  if (/^(close|hide)( the)?( chat| assistant)?$/.test(s)) return { kind: "close" };
  if (/^(new|start a new|fresh) (chat|conversation)$/.test(s)) return { kind: "new-chat" };
  const theme = s.match(/^(?:switch to |use |turn on |go )?(dark|light|system) (?:mode|theme)$/);
  if (theme) return { kind: "theme", theme: theme[1] as "dark" | "light" | "system" };
  const go = s.match(/^(?:go to|open|show(?: me)?|take me to|navigate to|switch to)\s+(.+)$/);
  if (go) {
    const page = findPage(go[1], pages);
    if (page) return { kind: "go", href: page.href, label: page.label };
  }
  return { kind: "ask", text };
}
