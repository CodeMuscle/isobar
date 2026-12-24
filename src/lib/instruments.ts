import type { HistoryTf, InstrumentId, Timeframe } from "./types";

export interface InstrumentMeta {
  id: InstrumentId;
  name: string;
  decimals: number;
  /** Price-per-point multiplier for one lot on the paper desk. */
  lotMultiplier: number;
  lotLabel: string;
}

export const INSTRUMENTS: readonly InstrumentMeta[] = [
  {
    id: "XAUUSD",
    name: "Gold",
    decimals: 2,
    lotMultiplier: 100,
    lotLabel: "100 oz",
  },
  {
    id: "BTCUSD",
    name: "Bitcoin",
    decimals: 2,
    lotMultiplier: 1,
    lotLabel: "1 BTC",
  },
  {
    id: "WTOIL",
    name: "WTI crude",
    decimals: 2,
    lotMultiplier: 1000,
    lotLabel: "1,000 bbl",
  },
  {
    id: "USTEC",
    name: "Nasdaq 100",
    decimals: 2,
    lotMultiplier: 1,
    lotLabel: "$1 / pt",
  },
] as const;

export const INSTRUMENT_IDS = INSTRUMENTS.map((i) => i.id);

export const instrumentMeta = (id: InstrumentId): InstrumentMeta => INSTRUMENTS.find((i) => i.id === id)!;

export const isInstrumentId = (v: unknown): v is InstrumentId =>
  typeof v === "string" && (INSTRUMENT_IDS as string[]).includes(v);

export const TIMEFRAMES: readonly {
  id: Timeframe;
  label: string;
  seconds: number;
}[] = [
  { id: "1m", label: "1m", seconds: 60 },
  { id: "5m", label: "5m", seconds: 300 },
  { id: "15m", label: "15m", seconds: 900 },
  { id: "1h", label: "1H", seconds: 3600 },
];

export const tfSeconds = (tf: Timeframe) => TIMEFRAMES.find((t) => t.id === tf)!.seconds;

export const isHistoryTf = (v: unknown): v is HistoryTf => v === "1d" || v === "4h" || isTimeframe(v);

export const isTimeframe = (v: unknown): v is Timeframe => typeof v === "string" && TIMEFRAMES.some((t) => t.id === v);
