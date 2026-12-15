import type { Metadata } from "next";
import { GoldCharts } from "@/components/pages/gold-charts";

export const metadata: Metadata = {
  title: "Gold charts · Isobar",
  description:
    "XAUUSD candles from 1 minute to daily with EMAs, VWAP, RSI, MACD, ATR, signals, support and resistance, and drawings.",
};

export default function Page() {
  return <GoldCharts />;
}
