/**
 * The weekly strategy review, run by .github/workflows/strategy-review.yml:
 *
 *   tsx scripts/strategy-review.ts fetch <bars.txt>              download the app's 5M history
 *   tsx scripts/strategy-review.ts run <bars.txt> <k> <n> <out>  backtest every n-th strategy from the k-th
 *   tsx scripts/strategy-review.ts post <out>...                 combine the parts and send the report
 *
 * fetch and post need ISOBAR_URL and RUNNER_TICK_SECRET. Nothing here changes the bot: the owner applies verdicts.
 */
import { readFileSync, writeFileSync } from "node:fs";
import {
  decodeBars,
  historyShortfall,
  MIN_REVIEW_YEARS,
  reviewReportSchema,
  reviewStrategySchema,
  type ReviewStrategy,
} from "../src/lib/review";
import { reviewBars, reviewJobs, runJob } from "../src/lib/review-run";

const [mode, ...args] = process.argv.slice(2);

function app() {
  const url = (process.env.ISOBAR_URL ?? "").replace(/\/+$/, "");
  const secret = process.env.RUNNER_TICK_SECRET ?? "";
  if (!url || !secret) throw new Error("Set ISOBAR_URL and RUNNER_TICK_SECRET");
  return {
    async get(path: string) {
      for (let attempt = 1; ; attempt++) {
        const res = await fetch(url + path, { headers: { Authorization: `Bearer ${secret}` } });
        if (res.ok) return res;
        if (attempt >= 4 || res.status < 500) throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
        await new Promise((r) => setTimeout(r, attempt * 5000));
      }
    },
    async post(path: string, body: unknown) {
      const res = await fetch(url + path, {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`);
    },
  };
}

async function fetchBars(out: string) {
  const a = app();
  const { index } = (await (await a.get("/api/review/bars")).json()) as { index: Record<string, number> };
  const months = Object.keys(index).sort();
  if (!months.length) throw new Error("No history stored yet: upload it on the Strategy review page first");
  if (months.length < MIN_REVIEW_YEARS * 12)
    throw new Error(
      `Only ${months.length} month${months.length === 1 ? "" : "s"} of history stored (${months[0]} to ${months[months.length - 1]}); the review needs at least ${MIN_REVIEW_YEARS} years. Upload gold's history (HistData or Dukascopy files) on the Strategy review page`,
    );
  const parts: string[] = new Array(months.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < months.length) {
        const i = next++;
        parts[i] = await (await a.get(`/api/review/bars?month=${months[i]}`)).text();
      }
    }),
  );
  writeFileSync(out, parts.filter(Boolean).join("\n"));
  console.log(`Fetched ${months.length} months (${months[0]} to ${months[months.length - 1]})`);
}

async function runShard(file: string, k: number, n: number, out: string) {
  const m5 = decodeBars(readFileSync(file, "utf8"));
  if (!m5?.length) throw new Error("No bars in " + file);
  const bars = reviewBars(m5);
  const now = Date.now();
  const results: ReviewStrategy[] = [];
  for (const [i, job] of reviewJobs().entries()) {
    if (i % n !== k) continue;
    const t0 = Date.now();
    const r = await runJob(job, bars, now);
    console.log(
      `${job.name}: ${r.trades} trades, ${r.totalR}R, ${r.verdict} (${Math.round((Date.now() - t0) / 1000)}s)`,
    );
    results.push(r);
  }
  writeFileSync(
    out,
    JSON.stringify({ results, from: m5[0].time * 1000, to: m5[m5.length - 1].time * 1000, bars: m5.length }),
  );
}

async function post(files: string[], started: number) {
  const parts = files.map(
    (f) => JSON.parse(readFileSync(f, "utf8")) as { results: unknown[]; from: number; to: number; bars: number },
  );
  const order = reviewJobs().map((j) => j.name);
  const strategies = parts
    .flatMap((p) => p.results.map((r) => reviewStrategySchema.parse(r)))
    .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  const report = reviewReportSchema.parse({
    generatedAt: Date.now(),
    dataFrom: parts[0].from,
    dataTo: parts[0].to,
    bars: parts[0].bars,
    durationSec: Math.round((Date.now() - started) / 1000),
    strategies,
  });
  const short = historyShortfall(report);
  if (short) throw new Error(`${short}. No report sent.`);
  await app().post("/api/review", report);
  const count = (v: string) => strategies.filter((s) => s.verdict === v).length;
  console.log(`Report sent: ${count("keep")} keep, ${count("watch")} watch, ${count("off")} switch off`);
}

const main = async () => {
  if (mode === "fetch" && args[0]) return fetchBars(args[0]);
  if (mode === "run" && args.length === 4) return runShard(args[0], Number(args[1]), Number(args[2]), args[3]);
  if (mode === "post" && args.length) return post(args, Number(process.env.REVIEW_STARTED_MS) || Date.now());
  throw new Error("Usage: fetch <file> | run <file> <k> <n> <out> | post <out>...");
};

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
