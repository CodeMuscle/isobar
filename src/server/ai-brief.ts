import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import {
  AI_NARRATIVE_JSON_SCHEMA,
  aiNarrativeSchema,
  keepPlausibleLevels,
  type AiBriefResponse,
  type AiNarrative,
  type AiProvider,
} from "@/lib/ai-brief";
import { buildBrief, type Brief } from "@/lib/brief";
import { fold } from "@/lib/candles";
import { formatIstDay, formatIstTime } from "@/lib/time";
import type { NewsItem } from "@/lib/types";
import { getCalendar } from "./calendar/service";
import { env } from "./env";
import { hub } from "./hub";
import { kv } from "./kv";
import { logger, redact } from "./log";
import { getNews } from "./news/service";

const log = logger("ai-brief");

const KV_KEY = "isobar:brief:v1";
/** After a failure, wait this long before asking the provider again. */
const RETRY_MS = 5 * 60_000;

export function aiStatus(): { provider: AiProvider | null; model: string | null } {
  const cfg = env();
  if (cfg.ANTHROPIC_API_KEY) return { provider: "claude", model: cfg.ANTHROPIC_MODEL };
  if (cfg.GEMINI_API_KEY) return { provider: "gemini", model: cfg.GEMINI_MODEL || null };
  return { provider: null, model: null };
}

interface Stored {
  provider: AiProvider;
  model: string;
  narrative: AiNarrative;
  price: number;
  writtenAt: number;
}

interface State {
  stored: Stored | null;
  inflight?: Promise<void>;
  lastFailAt: number;
  error?: string;
  geminiModels?: { list: string[]; at: number };
}
const g = globalThis as unknown as { __aiBrief?: State };
const state: State = (g.__aiBrief ??= { stored: null, lastFailAt: 0 });

const SYSTEM = `You write a short market brief on spot gold (XAUUSD) for an intraday trader in India.
Use only the facts you are given: prices, indicator readings, levels, scheduled events and headlines.
Never invent a price, level, figure or event. Every price you mention must appear in the facts.
Write plainly, in British English, without hype. This is information, not financial advice:
do not tell the reader to buy or sell; describe conditions, triggers and risks.`;

function factsFor(b: Brief, news: NewsItem[], now: number): string {
  const lines = [
    `Time: ${formatIstDay(now)} ${formatIstTime(now)} IST`,
    `Gold price: ${b.price.toFixed(2)}`,
    `Rule-based read: ${b.direction} (${b.headline}); confidence ${b.confidence}/100`,
    `Trend by timeframe: ${b.byTf.map((x) => `${x.tf} ${x.label}`).join(", ")}`,
    `Summary of indicators: ${b.summary}`,
    ...b.evidence.map((e) => `Evidence: ${e}`),
    ...b.indicators.map((i) => `Indicator: ${i.name} = ${i.value} (${i.read})`),
    ...b.levels.map((l) => `Level: ${l.kind} ${l.price.toFixed(2)} (${l.note})`),
    `Bull trigger: ${b.bull.trigger}; targets ${b.bull.targets}; invalidation ${b.bull.invalidation}`,
    `Bear trigger: ${b.bear.trigger}; targets ${b.bear.targets}; invalidation ${b.bear.invalidation}`,
    ...b.avoid.map((a) => `Caution: ${a}`),
    ...b.events.map(
      (e) =>
        `Scheduled: ${formatIstDay(e.time)} ${formatIstTime(e.time)} IST, ${e.currency} ${e.title} (${e.impact} impact` +
        `${e.forecast ? `, forecast ${e.forecast}` : ""}${e.previous ? `, previous ${e.previous}` : ""})`,
    ),
    ...news.map((n) => `Headline (${formatIstTime(n.time)} IST, ${n.source}): ${n.headline}`),
  ];
  return lines.join("\n");
}

async function gatherFacts(now: number): Promise<{ brief: Brief; facts: string } | { error: string }> {
  const h = hub();
  const [m15, h1, d1, cal, news] = await Promise.all([
    h.getCandles("XAUUSD", "15m"),
    h.getCandles("XAUUSD", "1h"),
    h.getCandles("XAUUSD", "1d"),
    getCalendar().catch(() => null),
    getNews().catch(() => null),
  ]);
  if (h1.candles.length < 60) return { error: h1.error ?? "Not enough gold candles yet" };
  const brief = buildBrief(
    { "15m": m15.candles, "1h": h1.candles, "4h": fold(h1.candles, 14400), "1d": d1.candles },
    cal?.events ?? [],
    now,
  );
  if (!brief) return { error: "Not enough gold candles yet" };
  const headlines = (news?.items ?? [])
    .filter((n) => n.tags.includes("XAUUSD") || n.tags.includes("macro"))
    .filter((n) => now - n.time < 24 * 3600_000)
    .slice(0, 8);
  return { brief, facts: factsFor(brief, headlines, now) };
}

class ProviderError extends Error {}

async function writeWithClaude(facts: string): Promise<{ text: string; model: string }> {
  const cfg = env();
  const client = new Anthropic({ apiKey: cfg.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 120_000 });
  try {
    const res = await client.beta.messages.create({
      model: cfg.ANTHROPIC_MODEL,
      max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "low", format: { type: "json_schema", schema: AI_NARRATIVE_JSON_SCHEMA } },
      messages: [{ role: "user", content: `Facts:\n${facts}\n\nWrite the brief as JSON.` }],
    });
    if (res.stop_reason === "refusal") throw new ProviderError("Claude declined to write the brief");
    const text = res.content.find((c) => c.type === "text")?.text;
    if (!text) throw new ProviderError("Claude returned no text");
    return { text, model: res.model };
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new ProviderError("Anthropic refused the API key");
    if (e instanceof Anthropic.RateLimitError) throw new ProviderError("Anthropic rate limit reached");
    if (e instanceof Anthropic.APIError) throw new ProviderError(`Anthropic error ${e.status ?? ""}`.trim());
    throw new ProviderError("Couldn't reach Anthropic");
  }
}

async function geminiFetch(path: string, init?: RequestInit) {
  const cfg = env();
  try {
    return await fetch(`${cfg.GEMINI_API_URL.replace(/\/+$/, "")}${path}`, {
      ...init,
      headers: { "x-goog-api-key": cfg.GEMINI_API_KEY!, "Content-Type": "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new ProviderError("Couldn't reach Google's Gemini API");
  }
}

/** Ranks model names: newest stable Flash first, then previews, then Flash-Lite. */
export function rankGeminiModels(names: string[]): string[] {
  const score = (n: string) => {
    const m = /^gemini-(\d+(?:\.\d+)?)-flash(-lite)?(.*)$/.exec(n);
    if (!m) return null;
    const rest = m[3];
    if (/image|tts|audio|live|embedding|thinking|exp/.test(rest)) return null;
    const preview = /preview/.test(rest) ? 1 : 0;
    const lite = m[2] ? 1 : 0;
    return lite * 1000 + preview * 100 - Number(m[1]);
  };
  return names
    .map((n) => ({ n, s: score(n) }))
    .filter((x): x is { n: string; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s || a.n.length - b.n.length)
    .map((x) => x.n);
}

async function geminiCandidates(): Promise<string[]> {
  const pinned = env().GEMINI_MODEL;
  if (pinned) return [pinned];
  if (state.geminiModels && Date.now() - state.geminiModels.at < 24 * 3600_000) return state.geminiModels.list;
  const res = await geminiFetch("/v1beta/models?pageSize=1000");
  if (res.status === 400 || res.status === 401 || res.status === 403)
    throw new ProviderError("Google refused the Gemini API key");
  if (!res.ok) throw new ProviderError(`Gemini model list failed (${res.status})`);
  const body = (await res.json().catch(() => null)) as {
    models?: { name: string; supportedGenerationMethods?: string[] }[];
  } | null;
  const names = (body?.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""));
  const list = rankGeminiModels(names).slice(0, 4);
  if (!list.length) throw new ProviderError("No Gemini Flash model is available to this key");
  state.geminiModels = { list, at: Date.now() };
  return list;
}

async function writeWithGemini(facts: string): Promise<{ text: string; model: string }> {
  let last = "Gemini failed";
  for (const model of await geminiCandidates()) {
    const res = await geminiFetch(`/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [
          {
            role: "user",
            parts: [
              {
                text:
                  `Facts:\n${facts}\n\nReply with JSON only, matching this JSON Schema:\n` +
                  JSON.stringify(AI_NARRATIVE_JSON_SCHEMA),
              },
            ],
          },
        ],
        generationConfig: { responseMimeType: "application/json", temperature: 0.4 },
      }),
    });
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      const why = ((await res.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message;
      if (res.status !== 400 || /api key/i.test(why ?? ""))
        throw new ProviderError("Google refused the Gemini API key");
      last = `Gemini ${model} rejected the request`;
      continue;
    }
    if (res.status === 404 || res.status === 429 || res.status >= 500) {
      // Not on this key's plan, over its free quota, or busy: try the next model.
      last = res.status === 429 ? "Gemini free-tier quota reached; trying again later" : `Gemini ${model} unavailable`;
      continue;
    }
    const body = (await res.json().catch(() => null)) as {
      candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    } | null;
    const text = body?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("");
    if (!text) {
      last = `Gemini ${model} returned no text (${body?.candidates?.[0]?.finishReason ?? "no reason"})`;
      continue;
    }
    return { text, model };
  }
  throw new ProviderError(last);
}

function parseNarrative(text: string): AiNarrative {
  const json = text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "");
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new ProviderError("The model's reply wasn't valid JSON");
  }
  const p = aiNarrativeSchema.safeParse(raw);
  if (!p.success) throw new ProviderError("The model's reply didn't match the brief's shape");
  return p.data;
}

async function refresh(now: number) {
  const { provider } = aiStatus();
  if (!provider) return;
  try {
    const got = await gatherFacts(now);
    if ("error" in got) throw new ProviderError(got.error);
    const { text, model } = provider === "claude" ? await writeWithClaude(got.facts) : await writeWithGemini(got.facts);
    const narrative = keepPlausibleLevels(parseNarrative(text), got.brief.price);
    state.stored = { provider, model, narrative, price: got.brief.price, writtenAt: Date.now() };
    state.error = undefined;
    await kv()
      ?.set(KV_KEY, JSON.stringify(state.stored), env().BRIEF_REFRESH_MINUTES * 60 * 4)
      .catch(() => {});
    log.info("brief written", { provider, model });
  } catch (e) {
    state.lastFailAt = Date.now();
    state.error = e instanceof ProviderError ? e.message : "Couldn't write the brief";
    log.warn("brief failed", { provider, error: redact(e instanceof Error ? e.message : String(e)) });
  }
}

/** The shared brief: written at most once per BRIEF_REFRESH_MINUTES, whoever asks. */
export async function getAiBrief(): Promise<AiBriefResponse> {
  const { provider, model } = aiStatus();
  const everyMs = env().BRIEF_REFRESH_MINUTES * 60_000;
  if (!provider) return { provider, model, narrative: null, price: null, writtenAt: null, nextAt: null };

  if (!state.stored) {
    // Another server instance may have written one already.
    const raw = await kv()
      ?.get(KV_KEY)
      .catch(() => null);
    if (raw)
      try {
        const s = JSON.parse(raw) as Stored;
        const n = aiNarrativeSchema.safeParse(s.narrative);
        if (n.success && s.provider === provider) state.stored = { ...s, narrative: n.data };
      } catch {
        // ignore a bad stored copy
      }
  }
  const now = Date.now();
  const due = !state.stored || now - state.stored.writtenAt >= everyMs;
  if (due && now - state.lastFailAt >= RETRY_MS) {
    state.inflight ??= refresh(now).finally(() => {
      state.inflight = undefined;
    });
    await state.inflight;
  }
  const s = state.stored;
  return {
    provider,
    model: s?.model ?? model,
    narrative: s?.narrative ?? null,
    price: s?.price ?? null,
    writtenAt: s?.writtenAt ?? null,
    nextAt: s ? Math.max(s.writtenAt + everyMs, state.lastFailAt + RETRY_MS) : state.lastFailAt + RETRY_MS,
    error: state.error,
  };
}
