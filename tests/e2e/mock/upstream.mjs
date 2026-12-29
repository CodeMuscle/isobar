// Test double for Twelve Data (REST + WebSocket), Coinbase (REST + WebSocket), biquote (REST + SignalR),
// Finnhub news and the calendar feed.
// Used only by the Playwright suite; production never points here.
import http from "node:http";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.MOCK_PORT ?? 4010);
const BASE = {
  "XAU/USD": 4171.05,
  "WTI/USD": 71.42,
  NDX: 25812.4,
  "BTC-USD": 92418.5,
  // biquote names: oil and Nasdaq use the fallback names, so name resolution is exercised.
  XAUUSD: 4171.05,
  XTIUSD: 71.42,
  NAS100: 25812.4,
  // Context markets: no yields, so the "no free feed" state is exercised.
  DXY: 99.42,
  XAGUSD: 51.6,
  US500: 6862.4,
};
const BQ_INTERVAL = { "1m": "1min", "5m": "5min", "15m": "15min", "1h": "1h", "4h": "4h", "1d": "1day" };
const bqTick = (symbol) => ({
  symbol,
  mid: price(symbol),
  bid: price(symbol) - 0.1,
  ask: price(symbol) + 0.1,
  dayDiffPercent: 0.42,
  timestamp: new Date().toISOString(),
  lastQuoteAt: new Date().toISOString(),
  marketState: "open",
  stale: false,
  quoteAgeSeconds: 0,
});

function news() {
  const now = Math.floor(Date.now() / 1000);
  return [
    [now - 120, "Gold climbs as traders price in a Fed rate cut", "Reuters"],
    [now - 900, "Oil steadies after OPEC+ keeps output unchanged", "Bloomberg"],
    [now - 1800, "Nvidia lifts the Nasdaq to a record close", "CNBC"],
    [now - 3600, "Bitcoin ETF inflows rebound for a third day", "CoinDesk"],
  ].map(([datetime, headline, source], i) => ({
    category: "general",
    datetime,
    headline,
    id: 1000 + i,
    image: "",
    related: "",
    source,
    summary: `${headline}.`,
    url: `https://example.com/news/${1000 + i}`,
  }));
}
const price = (sym) => {
  const t = Date.now() / 1000;
  return +(BASE[sym] * (1 + 0.0008 * Math.sin(t / 7) + 0.0004 * Math.sin(t / 2.3))).toFixed(2);
};
const STEP = { "1min": 60, "5min": 300, "15min": 900, "1h": 3600, "4h": 14400, "1day": 86400 };
function series(sym, interval, n) {
  const step = STEP[interval];
  const end = Math.floor(Date.now() / 1000 / step) * step;
  let p = BASE[sym];
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const t = end - i * step;
    const o = p;
    const c = +(o * (1 + Math.sin(t / 997) * 0.0015 + Math.cos(t / 331) * 0.001)).toFixed(2);
    const h = +(Math.max(o, c) * 1.0007).toFixed(2);
    const l = +(Math.min(o, c) * 0.9993).toFixed(2);
    out.push({ t, o, h, l, c });
    p = c;
  }
  return out;
}

function calendar() {
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString().replace(".000Z", "+00:00");
  const ev = (mins, country, title, impact, forecast = "", previous = "") => ({
    title,
    country,
    date: iso(Math.floor((now + mins * 60_000) / 60_000) * 60_000),
    impact,
    forecast,
    previous,
  });
  return [
    ev(-300, "CNY", "Industrial Production y/y", "Medium", "5.4%", "5.6%"),
    ev(-120, "EUR", "German ZEW Economic Sentiment", "Medium", "12.5", "9.8"),
    ev(95, "GBP", "Claimant Count Change", "Medium", "25.4K", "29.8K"),
    ev(26 * 60 + 17, "USD", "CPI m/m", "High", "0.3%", "0.2%"),
    ev(26 * 60 + 17, "USD", "Core CPI m/m", "High", "0.2%", "0.3%"),
    ev(30 * 60, "USD", "Fed Chair Speaks", "Low"),
    ev(50 * 60, "USD", "Federal Funds Rate", "High", "3.50%", "3.75%"),
  ];
}

/**
 * The agent's scripted turns: first it calls tools (and proposes a trade or an alert when asked),
 * then it answers in words from what the tools returned.
 */
/** Sends a chat turn the way Groq streams it: server-sent events, the words a few at a time, then [DONE]. */
function streamTurn(res, turn) {
  const msg = turn.choices[0].message;
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  const chunk = (delta) =>
    res.write(`data: ${JSON.stringify({ model: turn.model, choices: [{ index: 0, delta }] })}\n\n`);
  const words = String(msg.content ?? "").match(/\S+\s*/g) ?? [];
  let i = 0;
  const next = () => {
    if (i < words.length) {
      chunk({ content: words.slice(i, i + 3).join("") });
      i += 3;
      return setTimeout(next, 120);
    }
    if (msg.tool_calls)
      msg.tool_calls.forEach((c, index) =>
        chunk({
          tool_calls: [
            { index, id: c.id, type: "function", function: { name: c.function.name, arguments: c.function.arguments } },
          ],
        }),
      );
    res.write("data: [DONE]\n\n");
    res.end();
  };
  chunk({ role: "assistant", content: "" });
  next();
}

function agentTurn(messages) {
  const reply = (message) => ({
    model: "openai/gpt-oss-120b",
    choices: [
      { message: { role: "assistant", ...message }, finish_reason: message.tool_calls ? "tool_calls" : "stop" },
    ],
  });
  const last = messages[messages.length - 1];
  const aboutTrade = String(messages[0]?.content ?? "").includes("This conversation is about one trade");
  const aboutSystem = String(messages[0]?.content ?? "").includes("This conversation is about how the app itself");
  if (aboutSystem) {
    if (last?.role === "tool") {
      const results = messages.filter((m) => m.role === "tool").map((m) => JSON.parse(m.content));
      const health = results.find((r) => r && r.feeds);
      const activity = results.find((r) => r && r.bot);
      const gold = health?.feeds?.find((f) => f.symbol === "XAUUSD");
      const refused = activity?.refusedOrders?.[0];
      return reply({
        content: [
          `Recorded: the gold feed is **${gold?.state ?? "unknown"}**.`,
          `Telegram: ${health?.telegram?.configured ? "set up" : "not set up"}, ${health?.telegram?.openIncidents?.length ?? 0} open incidents.`,
          refused ? `Last refused order: ${refused.reason}` : "No refused orders recorded.",
        ].join("\n\n"),
      });
    }
    return reply({
      content: "",
      tool_calls: [
        { id: "s1", type: "function", function: { name: "get_system_health", arguments: "{}" } },
        { id: "s2", type: "function", function: { name: "get_activity_log", arguments: "{}" } },
      ],
    });
  }
  if (aboutTrade) {
    if (last?.role === "tool") {
      const results = messages.filter((m) => m.role === "tool").map((m) => JSON.parse(m.content));
      const detail = results.find((r) => r && r.status);
      return reply({
        content: detail
          ? `**Overview** Recorded: a ${detail.side} of ${detail.symbol} at ${detail.entry}, ${detail.status}.\n\n**Lessons** Mock lesson.`
          : "I couldn't read this trade.",
      });
    }
    return reply({
      content: "",
      tool_calls: [
        { id: "t1", type: "function", function: { name: "get_trade_detail", arguments: "{}" } },
        { id: "t2", type: "function", function: { name: "get_trade_path", arguments: "{}" } },
      ],
    });
  }
  if (last?.role === "tool") {
    const results = messages.filter((m) => m.role === "tool").map((m) => JSON.parse(m.content));
    const snap = results.find(Array.isArray);
    const gold = snap?.find((s) => s.symbol === "XAUUSD");
    const failed = results.find((r) => r && !Array.isArray(r) && r.error);
    return reply({
      content: failed
        ? `I couldn't prepare that: ${failed.error}`
        : `Gold is trading around **${gold?.price}**.\n\n- Feed: ${gold?.feed}\n- Card below if you asked for one.`,
    });
  }
  const ask = String([...messages].reverse().find((m) => m.role === "user")?.content ?? "").toLowerCase();
  const p = price("XAUUSD");
  const calls = [{ id: "c1", type: "function", function: { name: "get_market_snapshot", arguments: "{}" } }];
  if (ask.includes("trade"))
    calls.push({
      id: "c2",
      type: "function",
      function: {
        name: "propose_trade",
        arguments: JSON.stringify({
          symbol: "XAUUSD",
          side: "buy",
          stop: +(p - 8).toFixed(2),
          target: +(p + 16).toFixed(2),
          strategy: "Test setup",
          reason: "Mock reason for the test.",
        }),
      },
    });
  if (ask.includes("alert"))
    calls.push({
      id: "c3",
      type: "function",
      function: {
        name: "propose_price_alert",
        arguments: JSON.stringify({
          symbol: "XAUUSD",
          direction: "above",
          price: +(p + 500).toFixed(2),
          note: "Mock alert",
        }),
      },
    });
  return reply({ content: null, tool_calls: calls });
}

const telegramSent = [];
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const send = (body, status = 200) => {
    res.writeHead(status, { "content-type": "application/json", "api-credits-left": "50" });
    res.end(JSON.stringify(body));
  };
  if (url.pathname.startsWith("/td/")) {
    if (req.headers.authorization !== "apikey test-key")
      return send({ status: "error", code: 401, message: "bad key" });
    const syms = (url.searchParams.get("symbol") ?? "").split(",");
    const each = (fn) => (syms.length === 1 ? fn(syms[0]) : Object.fromEntries(syms.map((s) => [s, fn(s)])));
    if (url.pathname === "/td/price") return send(each((s) => ({ price: String(price(s)) })));
    if (url.pathname === "/td/quote")
      return send(
        each((s) => ({
          symbol: s,
          close: String(price(s)),
          previous_close: String(BASE[s] * 0.996),
          is_market_open: true,
        })),
      );
    if (url.pathname === "/td/time_series") {
      const v = series(syms[0], url.searchParams.get("interval"), 200).reverse();
      const fmt = (t) => new Date(t * 1000).toISOString().slice(0, 19).replace("T", " ");
      return send({
        status: "ok",
        values: v.map((k) => ({
          datetime: fmt(k.t),
          open: String(k.o),
          high: String(k.h),
          low: String(k.l),
          close: String(k.c),
        })),
      });
    }
  }
  const m = url.pathname.match(/^\/cb\/products\/(.+)\/candles$/);
  if (m) {
    const g = Number(url.searchParams.get("granularity"));
    const iv = Object.entries(STEP).find(([, s]) => s === g)[0];
    return send(
      series("BTC-USD", iv, 300)
        .reverse()
        .map((k) => [k.t, k.l, k.h, k.o, k.c, 1]),
    );
  }
  if (url.pathname === "/fh/news") {
    if (req.headers["x-finnhub-token"] !== "test-fh") return send({ error: "Invalid API key" }, 401);
    return send(url.searchParams.get("category") === "general" ? news() : []);
  }
  if (url.pathname === "/bq/hubs/tick/negotiate" && req.method === "POST")
    return send({ negotiateVersion: 1, connectionToken: "mock-token", availableTransports: [] });
  if (url.pathname === "/bq/api/latest") {
    const syms = url.searchParams.getAll("symbols").filter((s) => s in BASE);
    return send(Object.fromEntries(syms.map((s) => [s, bqTick(s)])));
  }
  const bq = url.pathname.match(/^\/bq\/api\/([A-Z0-9]+)(\/ohlc)?$/);
  if (bq) {
    const [, sym, ohlc] = bq;
    if (!(sym in BASE)) return send({ error: "unknown symbol" }, 404);
    if (!ohlc) return send(bqTick(sym));
    const iv = BQ_INTERVAL[url.searchParams.get("interval")];
    const bars = series(sym, iv, Number(url.searchParams.get("limit") ?? 100)).reverse();
    return send({
      symbol: sym,
      interval: url.searchParams.get("interval"),
      bars: bars.map((k, i) => ({
        openTime: new Date(k.t * 1000).toISOString(),
        open: k.o,
        high: k.h,
        low: k.l,
        close: k.c,
        volume: 0,
        tickVolume: 10,
        isOpen: i === 0,
      })),
    });
  }
  // Gemini: a model list, then "out of free quota" on every model, so the brief falls back to Groq,
  // which answers with a canned brief. The AI path runs end to end without a real key.
  if (url.pathname === "/gm/v1beta/models")
    return send({
      models: [
        { name: "models/gemini-9.9-flash-lite", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-9.9-flash", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-9.9-flash-image", supportedGenerationMethods: ["generateContent"] },
      ],
    });
  if (url.pathname.startsWith("/gm/v1beta/models/") && req.method === "POST")
    return send({ error: { code: 429, message: "Quota exceeded", status: "RESOURCE_EXHAUSTED" } }, 429);
  if (url.pathname === "/groq/models")
    return send({
      object: "list",
      data: [
        { id: "whisper-large-v3", active: true },
        { id: "llama-3.1-8b-instant", active: true },
        { id: "openai/gpt-oss-120b", active: true },
      ],
    });
  if (url.pathname === "/groq/chat/completions" && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}");
      if (body.tools) {
        // System conversations answer slowly, so the progress shown while the agent works can be tested.
        const slow = String(body.messages?.[0]?.content ?? "").includes("how the app itself");
        const turn = agentTurn(body.messages ?? []);
        return setTimeout(() => (body.stream ? streamTurn(res, turn) : send(turn)), slow ? 900 : 0);
      }
      groqBrief();
    });
    return;
  }
  function groqBrief() {
    const brief = {
      bias: "Neutral",
      headline: "Gold holds its range ahead of US data",
      summary: "Mock brief for the test suite.",
      bullCase: "A close above resistance opens the way higher.",
      bearCase: "A close below support opens the way lower.",
      levels: [
        { price: price("XAUUSD"), note: "Price now" },
        { price: 1, note: "Made-up level the server should drop" },
      ],
      watch: ["US data"],
      risks: ["Headline risk"],
    };
    return send({
      model: "openai/gpt-oss-120b",
      choices: [{ message: { role: "assistant", content: JSON.stringify(brief) }, finish_reason: "stop" }],
    });
  }
  // Telegram: records what the app sends, for the tests to read back.
  if (url.pathname === "/tg/sent") return send(telegramSent);
  if (url.pathname === "/tg/reset" && req.method === "POST") {
    telegramSent.length = 0;
    return send({ ok: true });
  }
  if (/^\/tg\/bot[^/]+\/sendMessage$/.test(url.pathname) && req.method === "POST") {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      telegramSent.push(JSON.parse(raw || "{}").text);
      send({ ok: true, result: {} });
    });
    return;
  }
  // GitHub's pull request list, for the report's build timeline.
  if (url.pathname === "/gh/repos/acme/isobar/pulls")
    return send(
      url.searchParams.get("page") === "1"
        ? [
            { number: 3, title: "Trades on the chart", merged_at: "2026-12-20T10:00:00Z", base: { ref: "main" } },
            { number: 2, title: "Telegram alerts", merged_at: "2026-12-10T10:00:00Z", base: { ref: "main" } },
            { number: 4, title: "Closed without merging", merged_at: null, base: { ref: "main" } },
            { number: 1, title: "App shell", merged_at: "2026-12-01T10:00:00Z", base: { ref: "main" } },
          ]
        : [],
    );
  if (url.pathname === "/ff/thisweek.json") return send(calendar());
  if (url.pathname === "/ff/down.json") return send({ error: "down" }, 503);
  send({ error: "not found" }, 404);
});

const tdWss = new WebSocketServer({ noServer: true });
const cbWss = new WebSocketServer({ noServer: true });
const bqWss = new WebSocketServer({ noServer: true });
const RS = "\u001e";
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/tdws") {
    if (url.searchParams.get("apikey") !== "test-key") return socket.destroy();
    tdWss.handleUpgrade(req, socket, head, (ws) => {
      let syms = [];
      const t = setInterval(() => {
        for (const s of syms)
          ws.send(
            JSON.stringify({ event: "price", symbol: s, price: price(s), timestamp: Math.floor(Date.now() / 1000) }),
          );
      }, 1000);
      ws.on("message", (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.action === "subscribe") {
          syms = msg.params.symbols.split(",");
          ws.send(
            JSON.stringify({
              event: "subscribe-status",
              status: "ok",
              success: syms.map((symbol) => ({ symbol })),
              fails: [],
            }),
          );
        } else if (msg.action === "heartbeat") ws.send(JSON.stringify({ event: "heartbeat", status: "ok" }));
      });
      ws.on("close", () => clearInterval(t));
    });
  } else if (url.pathname === "/cbws") {
    cbWss.handleUpgrade(req, socket, head, (ws) => {
      const t = setInterval(
        () =>
          ws.send(
            JSON.stringify({
              type: "ticker",
              product_id: "BTC-USD",
              price: String(price("BTC-USD")),
              open_24h: "91760.00",
              time: new Date().toISOString(),
            }),
          ),
        500,
      );
      ws.on("close", () => clearInterval(t));
    });
  } else if (url.pathname === "/bq/hubs/tick") {
    bqWss.handleUpgrade(req, socket, head, (ws) => {
      let syms = [];
      const t = setInterval(() => {
        // NAS100 is never streamed, so the suite covers the quote-polling fallback.
        for (const s of syms.filter((x) => x !== "NAS100"))
          ws.send(JSON.stringify({ type: 1, target: "ReceiveTick", arguments: [bqTick(s)] }) + RS);
      }, 400);
      const ping = setInterval(() => ws.send(JSON.stringify({ type: 6 }) + RS), 15_000);
      ws.on("message", (raw) => {
        for (const frame of String(raw).split(RS).filter(Boolean)) {
          const m = JSON.parse(frame);
          if (m.protocol === "json") ws.send(`{}${RS}`);
          else if (m.type === 1 && m.target === "Subscribe") {
            syms = [...new Set([...syms, ...[m.arguments[0]].flat()])];
            if (m.invocationId) ws.send(JSON.stringify({ type: 3, invocationId: m.invocationId }) + RS);
          }
        }
      });
      ws.on("close", () => {
        clearInterval(t);
        clearInterval(ping);
      });
    });
  } else socket.destroy();
});

server.listen(PORT, () => console.log(`mock upstream on ${PORT}`));
