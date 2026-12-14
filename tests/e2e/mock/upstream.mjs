// Test double for Twelve Data (REST + WebSocket), Coinbase (REST + WebSocket) and the calendar feed.
// Used only by the Playwright suite; production never points here.
import http from "node:http";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.MOCK_PORT ?? 4010);
const BASE = { "XAU/USD": 4171.05, "WTI/USD": 71.42, NDX: 25812.4, "BTC-USD": 92418.5 };
const price = (sym) => {
  const t = Date.now() / 1000;
  return +(BASE[sym] * (1 + 0.0008 * Math.sin(t / 7) + 0.0004 * Math.sin(t / 2.3))).toFixed(2);
};
const STEP = { "1min": 60, "5min": 300, "15min": 900, "1h": 3600 };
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
  if (url.pathname === "/ff/thisweek.json") return send(calendar());
  if (url.pathname === "/ff/down.json") return send({ error: "down" }, 503);
  send({ error: "not found" }, 404);
});

const tdWss = new WebSocketServer({ noServer: true });
const cbWss = new WebSocketServer({ noServer: true });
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
  } else socket.destroy();
});

server.listen(PORT, () => console.log(`mock upstream on ${PORT}`));
