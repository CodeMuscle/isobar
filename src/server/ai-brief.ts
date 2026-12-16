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

/** Providers with a key, in the order they are tried: Claude, then Gemini, then Groq. */
export function aiProviders(): AiProvider[] {
  const cfg = env();
  return [
    cfg.ANTHROPIC_API_KEY ? ("claude" as const) : null,
    cfg.GEMINI_API_KEY ? ("gemini" as const) : null,
    cfg.GROQ_API_KEY ? ("groq" as const) : null,
  ].filter((x): x is AiProvider => x !== null);
}

const pinnedModel = (p: AiProvider) => {
  const cfg = env();
  return p === "claude" ? cfg.ANTHROPIC_MODEL : p === "gemini" ? cfg.GEMINI_MODEL || null : cfg.GROQ_MODEL || null;
};

export function aiStatus(): { provider: AiProvider | null; model: string | null; providers: AiProvider[] } {
  const providers = aiProviders();
  const provider = state.stored && providers.includes(state.stored.provider) ? state.stored.provider : providers[0];
  if (!provider) return { provider: null, model: null, providers };
  return {
    provider,
    model: state.stored?.provider === provider ? state.stored.model : pinnedModel(provider),
    providers,
  };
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
  groqModels?: { list: string[]; at: number };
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

export async function gatherFacts(now: number): Promise<{ brief: Brief; facts: string } | { error: string }> {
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

export class ProviderError extends Error {}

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

export async function geminiFetch(path: string, init?: RequestInit) {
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

export async function geminiCandidates(): Promise<string[]> {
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

export async function groqFetch(path: string, init?: RequestInit) {
  const cfg = env();
  try {
    return await fetch(`${cfg.GROQ_API_URL.replace(/\/+$/, "")}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${cfg.GROQ_API_KEY!}`, "Content-Type": "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new ProviderError("Couldn't reach Groq");
  }
}

/** Groq's chat models, best first for a short JSON brief. Speech, guard and agent models are left out. */
const GROQ_PREFERENCE = [
  /^openai\/gpt-oss-120b$/,
  /^llama-3\.3-70b/,
  /^openai\/gpt-oss-20b$/,
  /llama-4-maverick/,
  /kimi-k2/,
  /qwen/,
  /llama-4-scout/,
  /^llama-3\.1-8b/,
];
export function rankGroqModels(ids: string[]): string[] {
  const usable = ids.filter((id) => !/whisper|tts|playai|guard|compound|orpheus|safeguard|embed/i.test(id));
  const score = (id: string) => {
    const n = GROQ_PREFERENCE.findIndex((re) => re.test(id));
    return n === -1 ? GROQ_PREFERENCE.length : n;
  };
  return usable.sort((a, b) => score(a) - score(b) || a.localeCompare(b));
}

export async function groqCandidates(): Promise<string[]> {
  const pinned = env().GROQ_MODEL;
  if (pinned) return [pinned];
  if (state.groqModels && Date.now() - state.groqModels.at < 24 * 3600_000) return state.groqModels.list;
  const res = await groqFetch("/models");
  if (res.status === 401 || res.status === 403) throw new ProviderError("Groq refused the API key");
  if (!res.ok) throw new ProviderError(`Groq model list failed (${res.status})`);
  const body = (await res.json().catch(() => null)) as { data?: { id: string; active?: boolean }[] } | null;
  const ids = (body?.data ?? []).filter((m) => m.active !== false).map((m) => m.id);
  const list = rankGroqModels(ids).slice(0, 4);
  if (!list.length) throw new ProviderError("No Groq chat model is available to this key");
  state.groqModels = { list, at: Date.now() };
  return list;
}

async function writeWithGroq(facts: string): Promise<{ text: string; model: string }> {
  let last = "Groq failed";
  for (const model of await groqCandidates()) {
    const res = await groqFetch("/chat/completions", {
      method: "POST",
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: SYSTEM },
          {
            role: "user",
            content:
              `Facts:\n${facts}\n\nReply with a JSON object only, matching this JSON Schema:\n` +
              JSON.stringify(AI_NARRATIVE_JSON_SCHEMA),
          },
        ],
        response_format: { type: "json_object" },
        temperature: 0.4,
        max_completion_tokens: 4000,
      }),
    });
    if (res.status === 401 || res.status === 403) throw new ProviderError("Groq refused the API key");
    if (!res.ok) {
      // Retired model, a reply that wasn't JSON, over the free limit, or busy: try the next model.
      last =
        res.status === 429
          ? "Groq free-tier limit reached; trying again later"
          : `Groq ${model} failed (${res.status})`;
      continue;
    }
    const body = (await res.json().catch(() => null)) as {
      choices?: { message?: { content?: string | null }; finish_reason?: string }[];
    } | null;
    const text = body?.choices?.[0]?.message?.content;
    if (!text) {
      last = `Groq ${model} returned no text (${body?.choices?.[0]?.finish_reason ?? "no reason"})`;
      continue;
    }
    return { text, model };
  }
  throw new ProviderError(last);
}

const WRITERS: Record<AiProvider, (facts: string) => Promise<{ text: string; model: string }>> = {
  claude: writeWithClaude,
  gemini: writeWithGemini,
  groq: writeWithGroq,
};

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

/** Writes a fresh brief with the first provider that succeeds; each failure moves on to the next. */
async function refresh(now: number) {
  const providers = aiProviders();
  if (!providers.length) return;
  const got = await gatherFacts(now).catch(() => ({ error: "Couldn't gather the market facts" }));
  if ("error" in got) {
    state.lastFailAt = Date.now();
    state.error = got.error;
    return;
  }
  const errors: string[] = [];
  for (const provider of providers) {
    try {
      const { text, model } = await WRITERS[provider](got.facts);
      const narrative = keepPlausibleLevels(parseNarrative(text), got.brief.price);
      state.stored = { provider, model, narrative, price: got.brief.price, writtenAt: Date.now() };
      state.error = undefined;
      await kv()
        ?.set(KV_KEY, JSON.stringify(state.stored), env().BRIEF_REFRESH_MINUTES * 60 * 4)
        .catch(() => {});
      log.info("brief written", { provider, model, skipped: errors.length });
      return;
    } catch (e) {
      const why = e instanceof ProviderError ? e.message : "Couldn't write the brief";
      errors.push(why);
      log.warn("brief failed", { provider, error: redact(e instanceof Error ? e.message : String(e)) });
    }
  }
  state.lastFailAt = Date.now();
  state.error = errors.join(" · ");
}

/** The shared brief: written at most once per BRIEF_REFRESH_MINUTES, whoever asks. */
export async function getAiBrief(): Promise<AiBriefResponse> {
  const providers = aiProviders();
  const everyMs = env().BRIEF_REFRESH_MINUTES * 60_000;
  if (!providers.length)
    return { provider: null, model: null, providers, narrative: null, price: null, writtenAt: null, nextAt: null };

  if (!state.stored) {
    // Another server instance may have written one already.
    const raw = await kv()
      ?.get(KV_KEY)
      .catch(() => null);
    if (raw)
      try {
        const s = JSON.parse(raw) as Stored;
        const n = aiNarrativeSchema.safeParse(s.narrative);
        if (n.success && providers.includes(s.provider)) state.stored = { ...s, narrative: n.data };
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
  const { provider, model } = aiStatus();
  return {
    provider,
    providers,
    model,
    narrative: s?.narrative ?? null,
    price: s?.price ?? null,
    writtenAt: s?.writtenAt ?? null,
    nextAt: s ? Math.max(s.writtenAt + everyMs, state.lastFailAt + RETRY_MS) : state.lastFailAt + RETRY_MS,
    error: state.error,
  };
}
